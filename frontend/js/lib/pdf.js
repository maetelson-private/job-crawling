import { S } from "./core.js";

// 합친 포트폴리오: merges 공통 → 직무 pieces in the browser (pdf-lib) and shows the PDF in the sheet.
export function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve();
  return (S.pdfLibLoading ||= new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = "vendor/pdf-lib.min.js"; s.onload = ok; s.onerror = () => fail(new Error("PDF 도구를 불러오지 못했어요")); document.head.append(s);
  }));
}
