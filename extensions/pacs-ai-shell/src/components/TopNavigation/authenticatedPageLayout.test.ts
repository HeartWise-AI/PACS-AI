import { readFileSync } from 'fs';
import { resolve } from 'path';

const authenticatedPages = [
  ['worklist', '../../worklist/WorkList.tsx', 'WorklistTopNavigation'],
  ['AI Models', '../../routes/AIModels/AIModels.tsx', 'TopNavigation'],
  ['settings', '../../routes/Settings/Settings.tsx', 'TopNavigation'],
  ['members', '../../routes/Members/Members.tsx', 'TopNavigation'],
  ['Kibana logs', '../../routes/KibanaLogs/KibanaLogs.tsx', 'TopNavigation'],
  ['workspace settings', '../../routes/WorkspaceSettings/WorkspaceSettings.tsx', 'TopNavigation'],
  ['informed consent', '../../routes/User/Consent/Consent.tsx', 'TopNavigation'],
] as const;

describe('authenticated page top-navigation layout', () => {
  test.each(authenticatedPages)('%s uses the stable shared top-bar layout', (_name, file, nav) => {
    const source = readFileSync(resolve(__dirname, file), 'utf8');

    expect(source).toContain(`<${nav}`);
    expect(source).toMatch(/flex h-screen w-screen[^"]*flex-col/);
    expect(source).toMatch(/<main[^>]*className="[^"]*min-h-0[^"]*grow[^"]*overflow-(y-)?auto/);
    expect(source).not.toMatch(/components\/(Sidebar|SidebarAdmin|HeaderPanel)/);
  });

  test('worklist owns viewport scrolling without widening the document', () => {
    const source = readFileSync(resolve(__dirname, '../../worklist/WorkList.tsx'), 'utf8');

    expect(source).toContain(
      'flex h-screen w-screen max-w-full flex-col overflow-hidden bg-[#151815]'
    );
    const mainClassName = source.match(/<main[^>]*className="([^"]*)"/)?.[1] ?? '';
    expect(mainClassName).toContain('min-h-0');
    // The page is the only thing that scrolls, sideways too.
    expect(mainClassName).toContain('overflow-auto');
    expect(source).toContain('w-full min-w-[1120px] table-fixed');
  });
});
