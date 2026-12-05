import type { Book } from "@/types";

/**
 * Kakao Book Search client.
 *
 * 2026-10-30 알라딘 OpenAPI 서비스 종료에 따라 이 앱의 검색 백엔드를 카카오 책 검색으로 되돌렸다.
 *  - 문서: https://developers.kakao.com/docs/ko/daum-search/dev-guide#search-book
 *  - 엔드포인트: GET https://dapi.kakao.com/v3/search/book
 *  - 인증: Authorization: KakaoAK ${REST_API_KEY}
 *
 * 호출 경로
 *  1. Electron IPC (메인 프로세스가 키를 들고 요청 → CORS 없음)
 *  2. Vite dev 프록시 /kakao-api (브라우저에서 개발할 때)
 *  3. 직접 fetch (그 외)
 */

export type KakaoDoc = {
  title: string;
  authors: string[];
  publisher: string;
  translators: string[];
  contents: string;
  isbn: string;
  thumbnail: string;
  url: string;
  datetime: string;
  price?: number;
  sale_price?: number;
  status?: string;
};

export type KakaoResult = {
  documents: KakaoDoc[];
  meta: { total_count: number; pageable_count?: number; is_end: boolean };
};

export type SearchOptions = {
  page?: number;
  size?: number;
  /** title | isbn | publisher | person — 비우면 전체 필드 검색 */
  target?: "title" | "isbn" | "publisher" | "person";
};

/** 카카오 오류 응답을 사용자가 읽을 수 있는 문장으로 바꾼다. */
function toMessage(status: number, serverMessage?: string): string {
  if (status === 401 || status === 403) return "카카오 REST API 키가 올바르지 않습니다. 설정에서 다시 확인해 주세요.";
  if (status === 429) return "검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
  return serverMessage || `Kakao API error ${status}`;
}

export async function searchBook(
  query: string,
  apiKey: string,
  options: SearchOptions = {},
): Promise<KakaoResult> {
  const { page = 1, size = 20, target } = options;
  if (!query.trim()) return { documents: [], meta: { total_count: 0, is_end: true } };

  const params = { query: query.trim(), page, size, ...(target ? { target } : {}) };

  // 1) Electron
  if (window.electronAPI?.searchBook) {
    return window.electronAPI.searchBook({ ...params, apiKey });
  }

  if (!apiKey) throw new Error("설정에서 카카오 REST API 키를 입력해 주세요.");

  // 2) Vite dev 프록시, 3) 직접 호출
  const useProxy = typeof window !== "undefined" && !!(import.meta as { env?: { DEV?: boolean } }).env?.DEV;
  const base = useProxy ? "/kakao-api" : "https://dapi.kakao.com";
  const url = new URL(`${base}/v3/search/book`, window.location.origin);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `KakaoAK ${apiKey}` },
  });
  if (!res.ok) {
    let serverMessage: string | undefined;
    try {
      const body = (await res.json()) as { message?: string };
      serverMessage = body?.message;
    } catch {
      // 본문이 JSON이 아닐 수 있다.
    }
    throw new Error(toMessage(res.status, serverMessage));
  }
  const data = (await res.json()) as KakaoResult;
  data.documents = Array.isArray(data.documents) ? data.documents : [];
  return data;
}

/**
 * Kakao returns ISBNs as "10digit 13digit" or just one; we keep the 13-digit form
 * when present because it's more stable as a unique key.
 */
export function pickIsbn(isbnField: string): string {
  if (!isbnField) return "";
  const parts = isbnField.trim().split(/\s+/);
  return parts.find((p) => p.length === 13) ?? parts[0] ?? "";
}

/** "2014-11-17T00:00:00.000+09:00" → "2014-11-17" */
export function pickDate(datetime: string): string {
  const m = String(datetime || "").match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : "";
}

/**
 * Kakao Book Search has no category field, so we infer a couple of rough
 * categories from the title/contents. Keeps the "카테고리" view usable.
 */
export function inferCategories(doc: KakaoDoc): string[] {
  const text = `${doc.title} ${doc.contents}`.toLowerCase();
  const rules: Array<[string, RegExp]> = [
    ["소설", /소설|novel|fiction|장편|단편/],
    ["에세이", /에세이|essay|산문/],
    ["시", /\b시집\b|poetry|시모음/],
    ["자기계발", /자기계발|성공|습관|동기부여|self[- ]?help/],
    ["경제/경영", /경제|경영|투자|주식|비즈니스|business|finance|economics/],
    ["과학", /과학|물리|화학|생물|천문|science|physics|biology/],
    ["역사", /역사|조선|고려|history|전쟁/],
    ["철학", /철학|philosophy|형이상학/],
    ["심리학", /심리|psychology/],
    ["예술", /예술|미술|사진|디자인|art|design/],
    ["IT/컴퓨터", /프로그래밍|컴퓨터|소프트웨어|코딩|programming|algorithm|software/],
    ["만화", /만화|웹툰|comic|manga/],
    ["어린이", /동화|어린이|children|kids/],
  ];
  const hits = rules.filter(([, re]) => re.test(text)).map(([name]) => name);
  return hits.length > 0 ? hits : ["기타"];
}

export function kakaoDocToBook(doc: KakaoDoc): Omit<Book, "id" | "dateAdded" | "rating" | "comment"> {
  return {
    title: doc.title,
    authors: doc.authors ?? [],
    publisher: doc.publisher ?? "",
    translators: doc.translators ?? [],
    isbn: pickIsbn(doc.isbn),
    thumbnail: doc.thumbnail ?? "",
    contents: doc.contents ?? "",
    url: doc.url,
    publishedAt: pickDate(doc.datetime),
    categories: inferCategories(doc),
  };
}
