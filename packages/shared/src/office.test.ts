import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { extractDocxText, isDocxDocument, WORD_DOCX_MIME } from "./office.js";

function makeDocx(documentXml: string): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0" encoding="UTF-8"?><Types/>'),
    "word/document.xml": strToU8(documentXml),
  });
}

describe("Word .docx helpers", () => {
  it("uses the Office Open XML MIME type", () => {
    expect(WORD_DOCX_MIME).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
  });

  it("extracts paragraphs, tabs, line breaks and XML entities from word/document.xml", () => {
    const docx = makeDocx(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        "<w:document><w:body>" +
        "<w:p><w:r><w:t>Curriculum Vitae</w:t></w:r></w:p>" +
        "<w:p><w:r><w:t>Name: </w:t></w:r><w:r><w:t>Shojib &amp; Ahmed</w:t></w:r></w:p>" +
        "<w:p><w:r><w:t>Email</w:t><w:tab/><w:t>a@example.test</w:t></w:r></w:p>" +
        "<w:p><w:r><w:t>Line 1</w:t><w:br/><w:t>Line 2</w:t></w:r></w:p>" +
        "</w:body></w:document>",
    );

    expect(isDocxDocument(docx)).toBe(true);
    expect(extractDocxText(docx)).toBe(
      "Curriculum Vitae\nName: Shojib & Ahmed\nEmail\ta@example.test\nLine 1\nLine 2",
    );
  });

  it("rejects arbitrary ZIP archives and non-ZIP bytes", () => {
    const plainZip = zipSync({ "hello.txt": strToU8("not a docx") });
    expect(isDocxDocument(plainZip)).toBe(false);
    expect(() => extractDocxText(plainZip)).toThrow(/not a readable Word/);
    expect(isDocxDocument(strToU8("%PDF-1.7"))).toBe(false);
    expect(() => extractDocxText(strToU8("PK\x03\x04broken"))).toThrow(/not a readable Word/);
  });
});
