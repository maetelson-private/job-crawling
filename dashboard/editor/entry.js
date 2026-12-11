// Bundled into dashboard/static/vendor/editor.js (see dashboard/editor/README.md). Exposes window.CareerEditor.
import { CrepeBuilder } from "@milkdown/crepe/builder";
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { remarkGFMPlugin } from "@milkdown/kit/preset/gfm";
import { blockEdit } from "@milkdown/crepe/feature/block-edit";
import { cursor } from "@milkdown/crepe/feature/cursor";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { placeholder } from "@milkdown/crepe/feature/placeholder";
import { table } from "@milkdown/crepe/feature/table";
import { toolbar } from "@milkdown/crepe/feature/toolbar";
import "@milkdown/crepe/theme/common/reset.css";
import "@milkdown/crepe/theme/common/prosemirror.css";
import "@milkdown/crepe/theme/common/block-edit.css";
import "@milkdown/crepe/theme/common/cursor.css";
import "@milkdown/crepe/theme/common/list-item.css";
import "@milkdown/crepe/theme/common/link-tooltip.css";
import "@milkdown/crepe/theme/common/placeholder.css";
import "@milkdown/crepe/theme/common/table.css";
import "@milkdown/crepe/theme/common/toolbar.css";
import "@milkdown/crepe/theme/frame.css";

// Undo escapes that are safe to drop in these notes, such as \[확인 필요] and M\&A.
const tidy = (md) => md
  .replace(/\\&/g, "&")
  .replace(/\\~(?!~)/g, "~")
  .replace(/\\\[([^\]\n]*)\](?![(\[:])/g, "[$1]")
  .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
  .replace(/^<br \/>\n\n?/gm, "");   // empty paragraphs

async function create(root, markdown, onChange) {
  const crepe = new CrepeBuilder({ root, defaultValue: markdown || "" })
    .addFeature(cursor)
    .addFeature(listItem)
    .addFeature(linkTooltip)
    .addFeature(placeholder, { text: "'/'로 블록을 고르거나 '# ', '- ', '**굵게**'처럼 적어 보세요", mode: "doc" })
    .addFeature(table)
    .addFeature(toolbar)
    .addFeature(blockEdit, {
      textGroup: { label: "텍스트", text: { label: "본문" }, h1: { label: "제목 1" }, h2: { label: "제목 2" }, h3: { label: "제목 3" }, h4: null, h5: null, h6: null, quote: { label: "인용" }, divider: { label: "구분선" } },
      listGroup: { label: "목록", bulletList: { label: "글머리 기호" }, orderedList: { label: "번호 목록" }, taskList: { label: "체크리스트" } },
      advancedGroup: { label: "고급", image: null, codeBlock: { label: "코드" }, table: { label: "표" }, math: null },
    });
  // keep the file close to how it was written: '-' bullets and rules, no padded tables,
  // and a single '~' (as in 7~8월) is plain text, not strikethrough
  crepe.editor.config((ctx) => {
    ctx.set(remarkGFMPlugin.options.key, { singleTilde: false, tablePipeAlign: false });
    ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-", rule: "-" }));
  });
  crepe.on((l) => l.markdownUpdated((_, md, prev) => { if (md !== prev) onChange?.(tidy(md)); }));
  await crepe.create();
  return { markdown: () => tidy(crepe.getMarkdown()), destroy: () => crepe.destroy() };
}
window.CareerEditor = { create };
