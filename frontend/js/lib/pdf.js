import { S } from "./core.js";

// 합친 포트폴리오: merges 공통 → 직무 pieces in the browser (pdf-lib) and shows the PDF in the sheet.
export function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve();
  return (S.pdfLibLoading ||= new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = "vendor/pdf-lib.min.js"; s.onload = ok; s.onerror = () => fail(new Error("PDF 도구를 불러오지 못했어요")); document.head.append(s);
  }));
}

// Same-looking slides come in different sizes (Figma exports 1600px as 1600pt, browsers as 1200pt), so
// every landscape page is scaled to one width. Portrait pages keep their size.
export const PAGE_WIDTH = 1600;
function fitWidth(page) {
  const { width, height } = page.getCropBox(), turned = page.getRotation().angle % 180 !== 0;
  const w = turned ? height : width, h = turned ? width : height, k = PAGE_WIDTH / w;
  if (w <= h || Math.abs(k - 1) < 0.001) return;
  // page.scale() leaves a crop box that differs from the media box as it was, so scale the boxes here
  const boxes = ["MediaBox", "CropBox", "BleedBox", "TrimBox", "ArtBox"].map((n) => [n, page[`get${n}`]()]);
  page.scaleContent(k, k);
  page.scaleAnnotations(k, k);
  boxes.forEach(([n, b]) => page[`set${n}`](b.x * k, b.y * k, b.width * k, b.height * k));
}
export async function mergePdfs(files) {
  await loadPdfLib();
  const out = await PDFLib.PDFDocument.create();
  for (const bytes of files) {
    const src = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
    for (const page of await out.copyPages(src, src.getPageIndices())) fitWidth(out.addPage(page));
  }
  return out.save();
}
