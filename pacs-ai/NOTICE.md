# License notice

This repository is HeartWise-AI's fork of the [OHIF Viewer](https://github.com/OHIF/Viewers).

## Code: MIT, unchanged

The code of OHIF is Copyright (c) 2018 Open Health Imaging Foundation, MIT License: [LICENSE](../LICENSE), and the
`LICENSE` files in `extensions/`, `modes/` and `platform/`. The code that HeartWise-AI added (`extensions/pacs-ai-*`,
`modes/pacs-ai`, `pacs-ai/`) is also still MIT, as its `package.json` files say.

The viewer bundles [`shepherd.js`](https://github.com/shipshapecode/shepherd) 15.3.0, which is AGPL-3.0. A program that
contains it under that license cannot be offered under non-commercial terms, so the HeartWise code is not relicensed
while that package is in the build. Other npm packages keep their own licenses.

## HeartWise documentation: CC BY-NC 4.0

Copyright (c) 2024-2026 HeartWise-AI. Licensed under the Creative Commons Attribution-NonCommercial 4.0 International
license (SPDX `CC-BY-NC-4.0`), full text in [LICENSE-CC-BY-NC-4.0.txt](LICENSE-CC-BY-NC-4.0.txt):

- the Markdown files in `pacs-ai/`, `docs/agents/` and `docs/ohif-upgrade/`. Excerpts of OHIF code or text in them stay
  MIT.

Terms:

- **Attribution:** credit "PACS-AI, HeartWise-AI", link to <https://github.com/HeartWise-AI/PACS-AI> and to the license,
  and say whether you changed anything. In publications, please also cite the PACS-AI paper, and OHIF as its
  [README](../README.md) asks.
- **Non-commercial use only**, such as research. Commercial use requires written permission from HeartWise-AI:
  <https://heartwise.ai>.
- **Earlier versions:** everything published before this change (tag `v1.6.2` and earlier, and the commits up to this
  change) remains available under the MIT License.
