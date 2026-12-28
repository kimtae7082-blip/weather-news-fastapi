import unittest
from datetime import date
from unittest.mock import patch

from services import live_news

REGION = {"region_id": 1, "region_name": "서울"}
TODAY = date(2026, 12, 28)


def result(lines):
    text = "\n".join(line[0] for line in lines)
    annotations = []
    offset = 0
    for line, url, title in lines:
        annotations.append({"type": "url_citation", "start_index": offset + len(line) - 1,
                            "url": url, "title": title})
        offset += len(line) + 1
    return {"status": "completed", "output": [
        {"type": "web_search_call", "status": "completed"},
        {"type": "message", "content": [{"type": "output_text", "text": text,
                                       "annotations": annotations}]}
    ]}


class LiveNewsTests(unittest.TestCase):
    def setUp(self):
        live_news._cache.clear()

    def test_titles_and_urls_come_from_citations(self):
        page = "https://www.yna.co.kr/view/example"
        rows = live_news.cited_articles(result([
            ("2026-12-28 | 모델 문장", page, "출처에서 받은 제목"),
            ("2026-12-27 | 중복", page, "출처에서 받은 제목"),
            ("2026-12-28 | 외부", "https://yna.co.kr.evil.test/view/1", "가짜"),
            ("2026-12-10 | 오래된 기사", "https://newsis.com/view/old", "오래된 기사"),
            ("2026-12-29 | 미래 기사", "https://news1.kr/view/future", "미래 기사"),
            ("날짜 미확인", "https://news1.kr/view/unknown", "날짜 미확인"),
        ]), REGION, TODAY)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["news_title"], "출처에서 받은 제목")
        self.assertEqual(rows[0]["url"], page)
        self.assertEqual(rows[0]["source"], "연합뉴스")

    def test_no_search_is_not_treated_as_real_news(self):
        with self.assertRaises(ValueError):
            live_news.cited_articles({"status": "completed", "output": []}, REGION, TODAY)

    def test_uncited_output_is_not_displayed(self):
        self.assertEqual(live_news.cited_articles(result([]), REGION, TODAY), [])

    def test_non_https_is_rejected(self):
        self.assertIsNone(live_news.publisher_for("http://yna.co.kr/view/1"))
        self.assertIsNone(live_news.publisher_for("https://username@yna.co.kr/view/1"))

    def test_successful_search_is_cached_per_region(self):
        with patch.object(live_news, "search_region", return_value=[]) as search:
            first = live_news.latest(REGION)
            second = live_news.latest(REGION)
            self.assertEqual(first, second)
            self.assertEqual(first["refresh_seconds"], 1800)
            search.assert_called_once_with(REGION)

    def test_failure_is_cached_briefly(self):
        with patch.object(live_news, "search_region", side_effect=ValueError("검색 실패")) as search:
            for _ in range(2):
                with self.assertRaisesRegex(ValueError, "검색 실패"):
                    live_news.latest(REGION)
            search.assert_called_once_with(REGION)

    def test_api_uses_existing_key_and_web_search(self):
        with patch.dict("os.environ", {"OPENAI_API_KEY": "test-key", "OPENAI_MODEL": "gpt-4.1-mini", "OPENAI_NEWS_MODEL": "gpt-4.1-mini"}):
            with patch.object(live_news.httpx, "post") as post:
                post.return_value.status_code = 200
                post.return_value.json.return_value = result([])
                self.assertEqual(live_news.search_region(REGION), [])
                args, kwargs = post.call_args
                self.assertEqual(args[0], "https://api.openai.com/v1/responses")
                self.assertEqual(kwargs["headers"]["Authorization"], "Bearer test-key")
                self.assertEqual(kwargs["json"]["tools"][0]["type"], "web_search")
                self.assertNotIn("max_tool_calls", kwargs["json"])
                self.assertNotIn("filters", kwargs["json"]["tools"][0])

    def test_legacy_web_search_retries_only_http_400(self):
        with patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}):
            with patch.object(live_news.httpx, "post") as post:
                from unittest.mock import Mock
                bad, good = Mock(status_code=400), Mock(status_code=200)
                good.json.return_value = result([])
                post.side_effect = [bad, good]
                self.assertEqual(live_news.search_region(REGION), [])
                self.assertEqual(post.call_args_list[1].kwargs["json"]["tools"], [{"type": "web_search_preview"}])
                self.assertEqual(post.call_count, 2)

    def test_other_http_errors_are_not_retried(self):
        with patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}):
            with patch.object(live_news.httpx, "post") as post:
                post.return_value.status_code = 429
                post.return_value.json.return_value = {"error": {"code": "rate_limit_exceeded"}}
                with self.assertRaisesRegex(ValueError, "rate_limit_exceeded"):
                    live_news.search_region(REGION)
                self.assertEqual(post.call_count, 1)


if __name__ == "__main__":
    unittest.main()
