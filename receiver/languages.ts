export type SubtitleLanguage = {
  code: string;
  /** How stream tracks name it, without a region. */
  names: string[];
  /** Tracks to ask yt-dlp for. A pattern would also match every machine translation. */
  ytdl: string;
  /** Frequent words, to recognise it in a file. */
  words: RegExp;
};

const LANGUAGES: SubtitleLanguage[] = [
  {
    code: "en",
    names: ["en", "eng", "english"],
    ytdl: "en,en-US,en-GB,en-orig",
    words: /\b(the|you|and|what|that|this|is|are|have)\b/gi,
  },
  {
    code: "fr",
    names: ["fr", "fra", "fre", "french", "français"],
    ytdl: "fr,fr-FR,fr-CA,fr-orig",
    words: /\b(le|les|vous|est|pas|que|une|je|des)\b/gi,
  },
];

export function subtitleLanguage(code: string): SubtitleLanguage {
  const found = LANGUAGES.find((l) => l.code === code);
  if (!found) throw new Error(`Subtitles in "${code}" are not supported, only: ${LANGUAGES.map((l) => l.code).join(", ")}`);
  return found;
}
