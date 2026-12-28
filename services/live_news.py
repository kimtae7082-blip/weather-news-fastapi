"""OpenAI 웹 검색의 출처가 확인된 최신 날씨 기사 링크만 반환한다."""
import hashlib
import os
import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlsplit

import httpx

KST = timezone(timedelta(hours=9))
CACHE_SECONDS = 30 * 60
ERROR_SECONDS = 5 * 60
MAX_ARTICLES = 5
# 원문 언론사 주소만 사용한다. 지역신문을 포함해 필요할 때 목록을 추가한다.
PUBLISHERS = {
    "yna.co.kr": "연합뉴스", "newsis.com": "뉴시스", "news1.kr": "뉴스1",
    "kbs.co.kr": "KBS", "imbc.com": "MBC", "sbs.co.kr": "SBS",
    "ytn.co.kr": "YTN", "jtbc.co.kr": "JTBC", "khan.co.kr": "경향신문",
    "hani.co.kr": "한겨레", "mk.co.kr": "매일경제", "hankyung.com": "한국경제",
    "chosun.com": "조선일보", "joongang.co.kr": "중앙일보", "donga.com": "동아일보",
    "seoul.co.kr": "서울신문", "hankookilbo.com": "한국일보", "newspim.com": "뉴스핌",
    "kado.net": "강원도민일보", "kwnews.co.kr": "강원일보", "kookje.co.kr": "국제신문",
    "busan.com": "부산일보", "imaeil.com": "매일신문", "jjan.kr": "전북일보",
    "jndn.com": "전남일보", "jejunews.com": "제주일보", "cctoday.co.kr": "충청투데이",
}
_cache = {}
_locks = {}
_guard = threading.Lock()


def publisher_for(url):
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").lower()
        if (parsed.scheme != "https" or parsed.username or parsed.password
                or parsed.port not in (None, 443) or parsed.path in ("", "/")):
            return None
        for domain, publisher in PUBLISHERS.items():
            if host == domain or host.endswith("." + domain):
                return publisher
    except (TypeError, ValueError):
        pass
    return None


def cited_articles(result, region, today):
    """자유 생성 텍스트의 제목/URL은 사용하지 않고 API 출처 메타데이터만 사용한다."""
    if result.get("status") != "completed":
        raise ValueError("뉴스 검색이 완료되지 않았습니다.")
    output = result.get("output", [])
    if not any(item.get("type") == "web_search_call" and item.get("status") == "completed"
               for item in output):
        raise ValueError("웹 검색 결과가 없습니다. 모델의 웹 검색 설정을 확인하세요.")
    rows = {}
    for item in output:
        if item.get("type") != "message":
            continue
        for part in item.get("content", []):
            if part.get("type") != "output_text":
                continue
            text = part.get("text", "")
            for citation in part.get("annotations", []):
                if citation.get("type") != "url_citation":
                    continue
                url, title = citation.get("url"), citation.get("title")
                if not isinstance(url, str) or not isinstance(title, str):
                    continue
                publisher = publisher_for(url)
                title = " ".join(title.split())
                if not publisher or not title or len(title) > 300:
                    continue
                # 검색 모델이 출처와 같은 줄에 적은 날짜. 원문과 독립 대조한 날짜는 아니다.
                pos = citation.get("start_index")
                if not isinstance(pos, int) or not 0 <= pos < len(text):
                    continue
                line = text[text.rfind("\n", 0, pos) + 1: (text.find("\n", pos) if "\n" in text[pos:] else len(text))]
                match = re.match(r"^\s*(?:[-*]\s*)?(\d{4}-\d{2}-\d{2})\b", line)
                if not match:
                    continue
                try:
                    published = date.fromisoformat(match.group(1))
                except ValueError:
                    continue
                if not today - timedelta(days=2) <= published <= today:
                    continue
                if url in rows:
                    continue
                rows[url] = {
                    "id": hashlib.sha256(url.encode()).hexdigest()[:20],
                    "region_id": region["region_id"], "region": region["region_name"],
                    "news_title": title, "source": publisher, "url": url,
                    "published_date": published.isoformat(),
                }
    return sorted(rows.values(), key=lambda row: row["published_date"], reverse=True)[:MAX_ARTICLES]


def search_region(region):
    key = os.getenv("OPENAI_API_KEY", "").strip()
    model = os.getenv("OPENAI_NEWS_MODEL", os.getenv("OPENAI_MODEL", "gpt-4.1-mini")).strip()
    if not key or key.startswith("YOUR_") or not model:
        raise ValueError("기존 OPENAI_API_KEY와 모델 설정을 확인하세요.")
    today = datetime.now(KST).date()
    prompt = (
        f"한국 시간 {today.isoformat()} 기준 {region['region_name']} 시·도의 실제 날씨 관련 언론 기사 "
        f"(기상, 강수, 폭염·한파, 대설·호우·강풍)를 {today - timedelta(days=2)} 이후 발행된 것만 "
        "웹 검색해 최대 5개 찾으세요. 지역 관련성이 명확하고 기사 원문인 것만 사용하세요. "
        "번호나 머리말 없이 각 줄을 YYYY-MM-DD | 기사 제목 | 원문 출처 인용 형식으로 쓰고, 각 기사마다 실제 URL 인용을 "
        "같은 줄에 꼭 넣으세요. 날짜가 확인되지 않으면 제외하세요. 제목이나 날짜, URL을 만들지 마세요. "
        "기사 본문이나 요약은 작성하지 마세요. 결과가 없으면 없음이라고 쓰세요."
    )
    # 기존 모델별 옵션 호환성 차이를 줄이기 위해 최소 요청을 사용한다.
    # 도메인 허용 목록은 여전히 cited_articles()에서 서버 측 검증한다.
    prompt += " 검색 가능한 원문 언론사 도메인: " + ", ".join(PUBLISHERS) + ". 가능하면 한 번만 웹 검색하세요."
    try:
        payload = {"model": model, "store": False, "input": prompt,
                   "tools": [{"type": "web_search"}], "max_output_tokens": 2000}
        response = httpx.post(
            "https://api.openai.com/v1/responses",
            headers={"Authorization": "Bearer " + key}, json=payload, timeout=40)
        # 일부 기존 모델은 이전 검색 도구 이름만 지원한다. 400에만 한 번 재시도한다.
        if response.status_code == 400:
            payload = {**payload, "tools": [{"type": "web_search_preview"}]}
            response = httpx.post(
                "https://api.openai.com/v1/responses",
                headers={"Authorization": "Bearer " + key}, json=payload, timeout=40)
        if response.status_code != 200:
            details = []
            try:
                error = response.json().get("error", {})
                for field in ("code", "param", "type"):
                    value = error.get(field)
                    if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", value):
                        details.append(f"{field}={value}")
            except (ValueError, TypeError, AttributeError):
                pass
            suffix = " · " + ", ".join(details) if details else ""
            raise ValueError(f"OpenAI 웹 검색 실패(HTTP {response.status_code}{suffix}). API 권한·모델·사용량을 확인하세요.")
        return cited_articles(response.json(), region, today)
    except httpx.RequestError:
        raise ValueError("OpenAI 웹 검색 연결에 실패했습니다.") from None
    except (KeyError, TypeError, AttributeError):
        raise ValueError("뉴스 검색 응답을 읽지 못했습니다.") from None


def latest(region):
    """지역별 검색 결과를 30분간 재사용. 같은 지역의 동시 요청은 한 번만 검색."""
    region_id = region["region_id"]
    with _guard:
        lock = _locks.setdefault(region_id, threading.Lock())
    with lock:
        cached = _cache.get(region_id)
        if cached and time.monotonic() < cached["expires"]:
            if cached.get("error"):
                raise ValueError(cached["error"])
            return cached["data"]
        try:
            data = {"articles": search_region(region),
                    "checked_at": datetime.now(KST).isoformat(), "refresh_seconds": CACHE_SECONDS}
        except ValueError as exc:
            _cache[region_id] = {"error": str(exc), "expires": time.monotonic() + ERROR_SECONDS}
            raise
        _cache[region_id] = {"data": data, "expires": time.monotonic() + CACHE_SECONDS}
        return data
