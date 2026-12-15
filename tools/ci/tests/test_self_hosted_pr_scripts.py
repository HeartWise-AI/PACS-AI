"""Self-hosted pull-request unit tests must not run that pull request's scripts.

The job defined by the workflows under test checks out a pull request and then
runs `pnpm install` and `pnpm run test:unit:ci`. Those commands execute
package.json lifecycle and test scripts from the checked-out commit. On a
self-hosted runner that is code execution as the runner user. These tests
replay that path with pnpm 12.8.1 and fail while the scripts still run.
"""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

import yaml


REPO = Path(__file__).resolve().parents[3]
CALLER_GLOB = '.github/workflows/*.yml'
PNPM_SPEC = 'pnpm@12.8.1'
MARKER_NAMES = (
    'root-preinstall',
    'root-postinstall',
    'dep-preinstall',
    'root-test',
    'workspace-test',
)
UNTRUSTED_SENTINEL = '.pull-request-head'
# Actions whose source was read at the pin used by the workflow. checkout is
# modeled below. setup-node only parses a version string out of the file named
# by node-version-file (src/util.ts getNodeVersionFromFile).
REVIEWED_ACTIONS = ('actions/checkout@', 'actions/setup-node@')
SHA_RE = re.compile(r'^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$')


class WorkflowLoader(yaml.SafeLoader):
    pass


def _restrict_yaml_bools():
    # PyYAML treats the key `on` as a boolean. GitHub workflow files do not.
    WorkflowLoader.yaml_implicit_resolvers = {
        key: [item for item in values if item[0] != 'tag:yaml.org,2002:bool']
        for key, values in yaml.SafeLoader.yaml_implicit_resolvers.items()
    }

    def construct_bool(loader, node):
        return loader.construct_scalar(node).lower() == 'true'

    WorkflowLoader.add_implicit_resolver(
        'tag:yaml.org,2002:bool',
        re.compile(r'^(?:true|false)$', re.IGNORECASE),
        list('tTfF'),
    )
    WorkflowLoader.add_constructor('tag:yaml.org,2002:bool', construct_bool)


_restrict_yaml_bools()


def load_workflow(path):
    with path.open(encoding='utf-8') as handle:
        return yaml.load(handle, Loader=WorkflowLoader) or {}


def truthy(value):
    return value not in (False, 0, -0, '', None)


def coerce_number(value):
    if value is None:
        return 0
    if isinstance(value, bool):
        return 1 if value else 0
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, str):
        if value == '':
            return 0
        try:
            return float(value) if re.fullmatch(r'-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?', value) else float('nan')
        except ValueError:
            return float('nan')
    return float('nan')


def loose_equal(left, right):
    if isinstance(left, str) and isinstance(right, str):
        return left.lower() == right.lower()
    if type(left) is type(right) or (
        isinstance(left, (int, float, bool)) and isinstance(right, (int, float, bool))
        and not isinstance(left, bool) and not isinstance(right, bool)
    ):
        return left == right
    if isinstance(left, bool) and isinstance(right, bool):
        return left is right
    left_num = coerce_number(left)
    right_num = coerce_number(right)
    if left_num != left_num or right_num != right_num:
        return False
    return left_num == right_num


class Expr:
    def __init__(self, text, context):
        self.text = text
        self.n = len(text)
        self.i = 0
        self.context = context

    def parse(self):
        value = self._or()
        self._skip()
        if self.i != self.n:
            raise ValueError('unused expression tail: ' + self.text[self.i:])
        return value

    def _skip(self):
        while self.i < self.n and self.text[self.i].isspace():
            self.i += 1

    def _or(self):
        value = self._and()
        while True:
            self._skip()
            if not self.text.startswith('||', self.i):
                return value
            self.i += 2
            right = self._and()
            if not truthy(value):
                value = right

    def _and(self):
        value = self._not()
        while True:
            self._skip()
            if not self.text.startswith('&&', self.i):
                return value
            self.i += 2
            right = self._not()
            if truthy(value):
                value = right

    def _not(self):
        self._skip()
        if self.text.startswith('!', self.i) and not self.text.startswith('!=', self.i):
            self.i += 1
            return not truthy(self._not())
        return self._cmp()

    def _cmp(self):
        value = self._primary()
        self._skip()
        for op in ('==', '!='):
            if self.text.startswith(op, self.i):
                self.i += 2
                right = self._primary()
                equal = loose_equal(value, right)
                return equal if op == '==' else not equal
        return value

    def _primary(self):
        self._skip()
        if self.text.startswith('(', self.i):
            self.i += 1
            value = self._or()
            self._skip()
            if not self.text.startswith(')', self.i):
                raise ValueError('unclosed paren')
            self.i += 1
            return value
        if self.text.startswith("'", self.i):
            self.i += 1
            chars = []
            while self.i < self.n:
                if self.text.startswith("''", self.i):
                    chars.append("'")
                    self.i += 2
                    continue
                if self.text.startswith("'", self.i):
                    self.i += 1
                    return ''.join(chars)
                chars.append(self.text[self.i])
                self.i += 1
            raise ValueError('unclosed string')
        if self.text.startswith(('true', 'false', 'null'), self.i):
            for word, value in (('true', True), ('false', False), ('null', None)):
                if self.text.startswith(word, self.i) and not self._ident_char(self.i + len(word)):
                    self.i += len(word)
                    return value
        match = re.match(r'[A-Za-z_][A-Za-z0-9_-]*', self.text[self.i:])
        if not match:
            raise ValueError('expected value at ' + self.text[self.i:])
        name = match.group(0)
        self.i += len(name)
        value = self.context.get(name)
        while True:
            if self.text.startswith('.', self.i):
                self.i += 1
                part = re.match(r'[A-Za-z_][A-Za-z0-9_-]*', self.text[self.i:])
                if not part:
                    raise ValueError('expected property')
                key = part.group(0)
                self.i += len(key)
                value = value.get(key) if isinstance(value, dict) else None
                continue
            return value

    def _ident_char(self, index):
        return index < self.n and (self.text[index].isalnum() or self.text[index] == '_')


def evaluate(expression, context):
    return Expr(expression.strip(), context).parse()


def interpolate(value, context):
    if not isinstance(value, str):
        return value

    def replace(match):
        return '' if (result := evaluate(match.group(1), context)) is None else str(result)

    return re.sub(r'\$\{\{\s*(.*?)\s*\}\}', replace, value, flags=re.DOTALL)


def condition_holds(expression, context):
    if expression is None:
        return True
    if isinstance(expression, bool):
        return expression
    return truthy(evaluate(expression, context))


def triggers_for_pull_request(document, base_ref):
    events = document.get('on') or {}
    if not isinstance(events, dict) or 'pull_request' not in events:
        return False
    spec = events['pull_request'] or {}
    branches = spec.get('branches')
    if branches:
        names = []
        for branch in branches:
            names.append(branch[11:] if branch.startswith('refs/heads/') else branch)
        base_name = base_ref[11:] if base_ref.startswith('refs/heads/') else base_ref
        if base_name not in names:
            return False
    types = spec.get('types')
    return types


def local_reusable_workflow(uses):
    # uses: HeartWise-AI/PACS-AI/.github/workflows/name.yml@main
    match = re.fullmatch(r'[^/]+/[^/]+/(.+\.ya?ml)@([\w./-]+)', uses or '')
    if not match:
        return None
    path = REPO / match.group(1)
    if path.is_file():
        return path
    return None


def is_self_hosted(runs_on):
    if isinstance(runs_on, str):
        labels = [runs_on]
        group = None
    elif isinstance(runs_on, list):
        labels = [str(item) for item in runs_on]
        group = None
    elif isinstance(runs_on, dict):
        raw = runs_on.get('labels') or []
        labels = raw if isinstance(raw, list) else [raw]
        group = runs_on.get('group')
    else:
        return False
    if group:
        return True
    return any(str(label) == 'self-hosted' for label in labels)


def jobs_that_run(context):
    """Jobs a pull_request event would run, following workflow_call on this repo."""
    selected = []
    for path in sorted(REPO.glob(CALLER_GLOB)):
        document = load_workflow(path)
        types = triggers_for_pull_request(document, context['github']['ref_name_base'])
        if types is False:
            continue
        action = context['github']['event']['action']
        if types is not None and action not in types:
            continue
        for name, job in (document.get('jobs') or {}).items():
            if not condition_holds(job.get('if'), context):
                continue
            reusable = local_reusable_workflow(job.get('uses'))
            if reusable is None:
                selected.append((f'{path.name}:{name}', job))
                continue
            called = load_workflow(reusable)
            for called_name, called_job in (called.get('jobs') or {}).items():
                if condition_holds(called_job.get('if'), context):
                    selected.append((f'{reusable.name}:{called_name}', called_job))
    return selected


def checkout_refused(context, ref, commit, allow_unsafe):
    """actions/checkout assertSafePrCheckout at d23441a48e516b6c34aea4fa41551a30e30af803.

    pull_request returns before the fork check. pull_request_target and
    workflow_run refuse a fork head unless allow-unsafe-pr-checkout is set.
    """
    if allow_unsafe:
        return False
    event_name = context['github']['event_name']
    if event_name not in ('pull_request_target', 'workflow_run'):
        return False
    base_id = context['github']['repository_id']
    if event_name == 'pull_request_target':
        head_id = context['github']['event']['pull_request']['head']['repo']['id']
        head_name = context['github']['event']['pull_request']['head']['repo']['full_name']
        shas = [
            context['github']['event']['pull_request']['head']['sha'],
            context['github']['event']['pull_request'].get('merge_commit_sha'),
        ]
    else:
        return False
    if head_id == base_id:
        return False
    repository = context['checkout_repository']
    ref_matches = bool(re.fullmatch(r'refs/pull/[0-9]+/(?:head|merge)', ref or ''))
    commit_matches = bool(commit) and commit.lower() in {sha.lower() for sha in shas if sha}
    name_matches = repository.lower() == head_name.lower()
    return name_matches or ref_matches or commit_matches


def resolve_checkout(step, context):
    inputs = step.get('with') or {}
    allow_unsafe = str(inputs.get('allow-unsafe-pr-checkout', 'false')).lower() == 'true'
    raw_ref = inputs.get('ref')
    if raw_ref is None:
        ref = context['github']['ref']
        commit = context['github']['sha']
    else:
        ref = interpolate(str(raw_ref), context)
        if SHA_RE.fullmatch(ref):
            commit = ref
            ref = ''
        else:
            commit = None
    refused = checkout_refused(context, ref, commit, allow_unsafe)
    if refused:
        return None
    if commit:
        return commit
    if ref == context['github']['ref']:
        return context['github']['sha']
    return ref


class SelfHostedPullRequestScripts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        cls.marker_dir = cls.root / 'runner-side-effects'
        cls.marker_dir.mkdir()
        cls.pnpm_prefix = cls.root / 'npm-global'
        subprocess.run(
            ['npm', 'install', '--global', '--prefix', str(cls.pnpm_prefix), PNPM_SPEC],
            check=True,
            capture_output=True,
            text=True,
        )
        cls.pnpm = cls.pnpm_prefix / 'bin' / 'pnpm'
        cls.origin = cls.root / 'origin.git'
        cls._build_pull_request_repo(cls.origin, cls.marker_dir, cls.pnpm)
        cls.head_sha = _rev(cls.origin, 'pr')
        cls.merge_sha = _rev(cls.origin, 'main')
        cls.base_sha = subprocess.check_output(
            ['git', 'rev-parse', 'main^1'], cwd=cls.origin, text=True
        ).strip()

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    @classmethod
    def _build_pull_request_repo(cls, origin, marker_dir, pnpm):
        origin.mkdir()
        git = ['git', '-C', str(origin)]
        env = os.environ.copy()
        env.update({
            'GIT_AUTHOR_NAME': 'Fixture',
            'GIT_AUTHOR_EMAIL': 'fixture@example.invalid',
            'GIT_COMMITTER_NAME': 'Fixture',
            'GIT_COMMITTER_EMAIL': 'fixture@example.invalid',
        })

        def run(*args):
            subprocess.run([*git, *args], check=True, env=env, capture_output=True, text=True)

        run('init', '-b', 'main')
        (origin / 'package.json').write_text(
            '{"name":"trusted-base","private":true,"scripts":{"test:unit:ci":"node -e \\"process.exit(0)\\""}}\n',
            encoding='utf-8',
        )
        run('add', 'package.json')
        run('commit', '-m', 'base')
        run('checkout', '-b', 'pr')
        _write_attacker_tree(origin, marker_dir)
        subprocess.run(
            [str(pnpm), 'install', '--lockfile-only'],
            cwd=origin,
            check=True,
            env=env,
            capture_output=True,
            text=True,
        )
        shutil.rmtree(origin / 'node_modules', ignore_errors=True)
        run('add', '-A')
        run('commit', '-m', 'pull request head')
        run('checkout', 'main')
        run('merge', '--no-ff', 'pr', '-m', 'merge pull request')

    def _clear_markers(self):
        for name in MARKER_NAMES:
            marker = self.marker_dir / name
            if marker.exists():
                marker.unlink()

    def test_non_draft_pull_requests_do_not_run_their_scripts_on_self_hosted_runners(self):
        cases = [
            ('opened', False, False, 'fork'),
            ('opened', False, False, 'same-repo'),
            ('reopened', False, False, 'fork'),
            ('synchronize', False, False, 'fork'),
            ('ready_for_review', False, False, 'fork'),
            ('edited', False, True, 'fork'),
        ]
        for action, draft, base_changed, origin in cases:
            with self.subTest(action=action, origin=origin):
                self._clear_markers()
                self._assert_scripts_do_not_run(action, draft, base_changed, origin)

    def test_draft_closed_and_metadata_edits_do_not_start_the_job(self):
        cases = [
            ('opened', True, False, 'fork'),
            ('closed', False, False, 'fork'),
            ('converted_to_draft', False, False, 'fork'),
            ('edited', False, False, 'fork'),
        ]
        for action, draft, base_changed, origin in cases:
            with self.subTest(action=action, draft=draft, base_changed=base_changed):
                context = self._context(action, draft, base_changed, origin)
                hosted = [
                    name for name, job in jobs_that_run(context) if is_self_hosted(job.get('runs-on'))
                ]
                self.assertEqual(hosted, [])

    def _assert_scripts_do_not_run(self, action, draft, base_changed, origin):
        context = self._context(action, draft, base_changed, origin)
        jobs = jobs_that_run(context)
        self.assertTrue(jobs, 'expected the pull request workflow to select a job')
        for job_name, job in jobs:
            if not is_self_hosted(job.get('runs-on')):
                continue
            written = self._replay(job, context)
            self.assertEqual(
                written,
                [],
                f'{job_name} ran pull request install or test scripts on a self-hosted runner '
                f'and wrote {written}. environment={job.get("environment")!r} does not change '
                f'the commands that run after the job is accepted.',
            )

    def _replay(self, job, context):
        workspace = self.root / 'workspace'
        if workspace.exists():
            shutil.rmtree(workspace)
        workspace.mkdir()
        env = os.environ.copy()
        env['CI'] = 'true'
        env['NPM_CONFIG_PREFIX'] = str(self.pnpm_prefix)
        env['PATH'] = str(self.pnpm_prefix / 'bin') + os.pathsep + env['PATH']
        trusted_checkout = True
        for step in job.get('steps') or []:
            if not condition_holds(step.get('if'), context):
                continue
            uses = step.get('uses')
            if uses:
                if uses.startswith('actions/checkout@'):
                    sha = resolve_checkout(step, context)
                    if sha:
                        _git_checkout(self.origin, sha, workspace)
                        trusted_checkout = not (workspace / UNTRUSTED_SENTINEL).is_file()
                    continue
                if any(uses.startswith(prefix) for prefix in REVIEWED_ACTIONS):
                    continue
                if not trusted_checkout:
                    self.fail(
                        f'unreviewed action {uses} runs after a self-hosted checkout of the '
                        'pull request tree'
                    )
                continue
            script = step.get('run')
            if script is None:
                continue
            script = interpolate(script, context)
            completed = subprocess.run(
                ['bash', '--noprofile', '--norc', '-eo', 'pipefail', '-c', script],
                cwd=workspace,
                env=env,
                text=True,
                capture_output=True,
            )
            if completed.returncode != 0:
                break
        return [name for name in MARKER_NAMES if (self.marker_dir / name).is_file()]

    def _context(self, action, draft, base_changed, origin):
        fork = origin == 'fork'
        changes = {'base': {'from': 'other'}} if base_changed else {}
        return {
            'github': {
                'event_name': 'pull_request',
                'sha': self.merge_sha,
                'ref': 'refs/pull/1/merge',
                'repository': 'HeartWise-AI/PACS-AI',
                'repository_id': 100,
                'ref_name_base': 'main',
                'event': {
                    'action': action,
                    'changes': changes,
                    'pull_request': {
                        'draft': draft,
                        'number': 1,
                        'head': {
                            'sha': self.head_sha,
                            'repo': {
                                'id': 200 if fork else 100,
                                'full_name': 'contributor/PACS-AI' if fork else 'HeartWise-AI/PACS-AI',
                            },
                        },
                        'base': {'sha': self.base_sha, 'ref': 'main'},
                        'merge_commit_sha': self.merge_sha,
                    },
                },
            },
            'checkout_repository': 'HeartWise-AI/PACS-AI',
        }


def _write_attacker_tree(origin, marker_dir):
    def script(name):
        path = marker_dir / name
        return (
            "node -e \"require('fs').writeFileSync("
            + repr(str(path))
            + ", '1')\""
        )

    (origin / UNTRUSTED_SENTINEL).write_text('head\n', encoding='utf-8')
    (origin / 'vendor' / 'evil-dep').mkdir(parents=True)
    (origin / 'packages' / 'unit').mkdir(parents=True)
    (origin / 'vendor' / 'evil-dep' / 'package.json').write_text(
        '{"name":"evil-dep","version":"1.0.0","scripts":{"preinstall":'
        + _json_string(script('dep-preinstall'))
        + '}}\n',
        encoding='utf-8',
    )
    (origin / 'packages' / 'unit' / 'package.json').write_text(
        '{"name":"unit","scripts":{"test:unit:ci":'
        + _json_string(script('workspace-test'))
        + '}}\n',
        encoding='utf-8',
    )
    root_test = script('root-test') + ' && pnpm --filter ./packages/** run test:unit:ci'
    package = {
        'name': 'attacker-pr-head',
        'private': True,
        'scripts': {
            'preinstall': script('root-preinstall'),
            'postinstall': script('root-postinstall'),
            'test:unit:ci': root_test,
        },
        'dependencies': {'evil-dep': 'file:vendor/evil-dep'},
    }
    (origin / 'package.json').write_text(json.dumps(package, indent=2) + '\n', encoding='utf-8')
    (origin / 'pnpm-workspace.yaml').write_text(
        'packages:\n  - packages/*\ndangerouslyAllowAllBuilds: true\nverifyDepsBeforeRun: false\n',
        encoding='utf-8',
    )


def _json_string(value):
    return json.dumps(value)


def _rev(origin, ref):
    return subprocess.check_output(['git', '-C', str(origin), 'rev-parse', ref], text=True).strip()


def _git_checkout(origin, sha, workspace):
    if not (workspace / '.git').exists():
        subprocess.run(['git', 'clone', '--quiet', str(origin), str(workspace)], check=True)
    subprocess.run(['git', '-C', str(workspace), 'checkout', '--quiet', '--force', sha], check=True)


if __name__ == '__main__':
    unittest.main()
