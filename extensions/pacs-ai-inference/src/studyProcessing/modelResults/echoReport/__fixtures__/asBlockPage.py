"""Makes asBlockPage.json: the rows of the aortic stenosis screening on the report page of EchoAlign, for one invented exam
of each kind (grade, called or not, velocity or not) in the stored results of this folder. No patient data.

    asBlockPage.py UTILS DIR OUT.json    UTILS: inference-models/EchoAlign/utils of pacs-ai-backend (0e3df0f1)
                                         DIR: engineResults12, engineResults13 and olderResults, as JSON without brotli"""
import html
import json
import re
import sys

utils, folder, out = sys.argv[1:4]
sys.path.insert(0, utils)
import html_parser as page  # noqa: E402

FRENCH = ' · <span lang="fr">'


def both(cell):
    """The English and the French of a cell, without the sentence that explains the velocity."""
    if "<br>" in cell:
        en, fr = cell.split('<br><span lang="fr">')
        en, fr = en.split("; ")[0], fr.split(" ; ")[0]
    else:
        en, _, fr = cell.partition(FRENCH)
    return [html.unescape(re.sub("<[^>]*>", "", text)) for text in (en, fr or en)]


cases = []
for name in ("olderResults", "engineResults12", "engineResults13"):
    seen = set()
    with open(f"{folder}/{name}.json", encoding="utf-8") as file:
        results = json.load(file)
    for index, item in enumerate(results):
        sections = (item["result"].get("structuredReport") or {}).get("sections", [])
        screening = next((s.get("asScreening") for s in sections if s["id"] == "av"), None)
        if item.get("model", "EchoAlign") != "EchoAlign" or item.get("refused") or not screening:
            continue
        kind = (screening["grade"], screening["moderateOrSevereCalled"], screening["vmax"] is not None)
        if kind in seen:
            continue
        seen.add(kind)
        rows = re.findall(r"<tr[^>]*><td>(.*?)</td><td[^>]*>(.*?)</td></tr>", page._as_block({"asScreening": screening}))
        shown = [(both(label), both(value)) for label, value in rows]
        cases.append({"file": name, "index": index, "grade": kind[0], "called": kind[1],
                      **{lang: [[label[i], value[i]] for label, value in shown] for i, lang in enumerate(("en", "fr"))}})
with open(out, "w", encoding="utf-8") as file:
    json.dump(cases, file, ensure_ascii=False, indent=1)
    file.write("\n")
