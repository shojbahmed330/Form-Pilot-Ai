import { unzipSync, type UnzipFileInfo } from "fflate";

export const WORD_DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const MAX_DOCX_DOCUMENT_XML_BYTES = 10 * 1024 * 1024;

function isDocxDocumentXmlEntry(file: UnzipFileInfo): boolean {
  return file.name === "word/document.xml" && file.originalSize <= MAX_DOCX_DOCUMENT_XML_BYTES;
}

function hasZipLocalFileHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

function readDocxDocumentXml(bytes: Uint8Array): Uint8Array | null {
  if (!hasZipLocalFileHeader(bytes)) return null;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: isDocxDocumentXmlEntry });
  } catch {
    return null;
  }
  const documentXml = files["word/document.xml"];
  if (documentXml === undefined || documentXml.length === 0) return null;
  return documentXml;
}

/**
 * True only for a real Office Open XML Word document (.docx): a ZIP archive
 * containing a bounded word/document.xml part. Arbitrary ZIP files are rejected.
 */
export function isDocxDocument(bytes: Uint8Array): boolean {
  return readDocxDocumentXml(bytes) !== null;
}

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    if (entity === "amp") return "&";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    const numeric = entity.startsWith("#x")
      ? Number.parseInt(entity.slice(2), 16)
      : entity.startsWith("#")
        ? Number.parseInt(entity.slice(1), 10)
        : Number.NaN;
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > 0x10ffff) return match;
    try {
      return String.fromCodePoint(numeric);
    } catch {
      return match;
    }
  });
}

export function extractWordXmlText(documentXml: string): string {
  const tokenPattern =
    /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<\/w:p>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g;
  let text = "";
  for (const match of documentXml.matchAll(tokenPattern)) {
    const token = match[0];
    if (match[1] !== undefined) {
      text += decodeXmlEntities(match[1].replace(/<[^>]+>/g, ""));
    } else if (token === "</w:p>") {
      text += "\n";
    } else if (token.startsWith("<w:tab")) {
      text += "\t";
    } else {
      text += "\n";
    }
  }
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Extracts readable paragraph/table text from a Word .docx archive without
 * executing macros or rendering HTML. Throws if the archive is not a .docx.
 */
export function extractDocxText(bytes: Uint8Array): string {
  const documentXml = readDocxDocumentXml(bytes);
  if (documentXml === null) {
    throw new Error("document is not a readable Word (.docx) file");
  }
  const decoder = new TextDecoder("utf-8");
  return extractWordXmlText(decoder.decode(documentXml));
}
