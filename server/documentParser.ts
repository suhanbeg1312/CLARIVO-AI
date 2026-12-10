import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import { z } from 'zod';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.txt', '.md', '.eml', '.pdf', '.docx']);

export const ParseFilesRequestSchema = z.object({
  files: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        mimeType: z.string().trim().max(150).optional(),
        base64: z.string().min(1),
      })
    )
    .min(1)
    .max(5),
});

export interface ParsedDocumentOutput {
  id: string;
  name: string;
  format: string;
  text: string;
  charCount: number;
  uploadedAt: string;
}

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

function stripEmlHeadersAndFormat(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  const splitIdx = normalized.indexOf('\n\n');
  if (splitIdx < 0) return normalized;
  const headerPart = normalized.slice(0, splitIdx);
  const bodyPart = normalized.slice(splitIdx + 2);
  const keptHeaders = headerPart
    .split('\n')
    .filter((line) => /^(subject|from|to|date):/i.test(line))
    .join('\n');
  const cleanBody = bodyPart
    .replace(/--[a-zA-Z0-9._-]+--?/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return [keptHeaders, cleanBody].filter(Boolean).join('\n\n');
}

function sanitizeExtractedText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function parseUploadedDocuments(
  files: z.infer<typeof ParseFilesRequestSchema>['files']
): Promise<ParsedDocumentOutput[]> {
  const results: ParsedDocumentOutput[] = [];

  for (let idx = 0; idx < files.length; idx++) {
    const file = files[idx];
    const ext = getExtension(file.name);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new Error(
        `Unsupported file format "${file.name}". Allowed: .txt, .md, .eml, .pdf, .docx`
      );
    }

    const buffer = Buffer.from(file.base64, 'base64');
    if (buffer.byteLength === 0) {
      throw new Error(`File "${file.name}" is empty.`);
    }
    if (buffer.byteLength > MAX_FILE_BYTES) {
      throw new Error(`File "${file.name}" exceeds the 5 MB size limit.`);
    }

    let extracted = '';
    if (ext === '.txt' || ext === '.md') {
      extracted = buffer.toString('utf-8');
    } else if (ext === '.eml') {
      extracted = stripEmlHeadersAndFormat(buffer.toString('utf-8'));
    } else if (ext === '.docx') {
      const res = await mammoth.extractRawText({ buffer });
      extracted = res.value || '';
    } else if (ext === '.pdf') {
      const pdfRes = await extractText(new Uint8Array(buffer), { mergePages: true });
      extracted = Array.isArray(pdfRes.text)
        ? pdfRes.text.join('\n')
        : String(pdfRes.text || '');
    }

    const cleanText = sanitizeExtractedText(extracted).slice(0, 35000);
    if (cleanText.length < 10) {
      throw new Error(
        `Could not extract readable text from "${file.name}". Ensure it is not a scanned image-only file.`
      );
    }

    results.push({
      id: `doc-${Date.now()}-${idx}`,
      name: file.name,
      format: ext.replace('.', '').toUpperCase(),
      text: cleanText,
      charCount: cleanText.length,
      uploadedAt: new Date().toISOString(),
    });
  }

  return results;
}
