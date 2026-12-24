"""Vercel용: MySQL 없이 OpenWeather와 OpenAI만으로 동작합니다.

- 날씨는 화면을 열 때 바로 조회하고 10분 동안 재사용합니다.
- AI 기사는 지역마다 1시간에 한 번만 새로 작성합니다.
- 결과는 서버 메모리에만 있으므로 서버가 다시 시작되면 사라집니다.
"""
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from itertools import count

import httpx
from dotenv import load_dotenv
from fastapi import HTTPException

load_dotenv()

NAMES = {'seoul': '서울', 'busan': '부산', 'daegu': '대구', 'incheon': '인천',
         'gwangju': '광주', 'daejeon': '대전', 'ulsan': '울산', 'sejong': '세종',
         'gyeonggi': '경기', 'gangwon': '강원', 'chungbuk': '충북', 'chungnam': '충남',
         'jeonbuk': '전북', 'jeonnam': '전남', 'gyeongbuk': '경북', 'gyeongnam': '경남',
         'jeju': '제주'}
WEATHER_SECONDS = 600
NEWS_SECONDS = 3600
_weather = {'at': None, 'rows': []}
_news = {}
_weather_lock = threading.Lock()
_news_lock = threading.Lock()
_ids = count(int(time.time() * 1000))


def enabled():
    """Vercel이거나 DB 설정이 없으면 MySQL을 사용하지 않습니다."""
    return bool(os.getenv('VERCEL')) or not os.getenv('DB_HOST')


def regions():
    return [{'region_id': i, 'city_code': code, 'region_name': name}
            for i, (code, name) in enumerate(NAMES.items(), 1)]


def _fetch(region, key):
    from services.regions import COORDS
    from services.weather import status
    lat, lon = COORDS[region['city_code']]
    try:
        response = httpx.get('https://api.openweathermap.org/data/2.5/weather', timeout=15,
                             params={'lat': lat, 'lon': lon, 'appid': key, 'units': 'metric', 'lang': 'kr'})
        if response.status_code != 200:
            return response.status_code
        j = response.json()
        code = j['weather'][0]['id']
        return {'observation_id': region['region_id'], **region,
                'temperature': j['main']['temp'], 'humidity': j['main']['humidity'],
                'wind_speed': round(j['wind']['speed'] * 3.6, 2),
                'precipitation': float(j.get('rain', {}).get('1h', 0)) + float(j.get('snow', {}).get('1h', 0)),
                'weather_code': code, 'weather_status': status(code),
                'observed_at': datetime.fromtimestamp(j['dt'], timezone.utc).isoformat()}
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError):
        return 0


def observations():
    key = os.getenv('OPENWEATHER_API_KEY', '').strip()
    if not key or key.startswith('YOUR_'):
        raise HTTPException(503, 'OPENWEATHER_API_KEY가 없습니다. Vercel의 Production 환경 변수에 넣고 재배포하세요.')
    with _weather_lock:
        if _weather['at'] is not None and time.monotonic() - _weather['at'] < WEATHER_SECONDS:
            return [dict(r) for r in _weather['rows']]
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda r: _fetch(r, key), regions()))
        rows = [r for r in results if isinstance(r, dict)]
        if not rows:
            if 401 in results:
                raise HTTPException(502, 'OpenWeather 키가 올바르지 않거나 아직 활성화되지 않았습니다.')
            if 429 in results:
                raise HTTPException(502, 'OpenWeather 요청 한도를 초과했습니다. 잠시 후 다시 시도하세요.')
            raise HTTPException(502, 'OpenWeather에 연결하지 못했습니다. 잠시 후 다시 시도하세요.')
        _weather.update(at=time.monotonic(), rows=rows)
        return [dict(r) for r in rows]


def events():
    from services.weather import event_rules
    found = []
    for o in observations():
        for name, level, description in event_rules(o):
            found.append({'event_id': len(found) + 1, 'region_id': o['region_id'],
                          'region_name': o['region_name'], 'event_type': name,
                          'severity_level': level, 'description': description,
                          'created_at': o['observed_at']})
    return found


def list_news():
    return sorted((dict(n) for n in list(_news.values())), key=lambda n: n['created_at'], reverse=True)


def generate_observation(observation):
    from services.ai_news import article_content, configuration, facts_for, request_article
    key, model = configuration()
    region_id = observation['region_id']
    with _news_lock:
        saved = _news.get(region_id)
        if saved:
            age = datetime.now(timezone.utc) - datetime.fromisoformat(saved['created_at'])
            if age.total_seconds() < NEWS_SECONDS:
                return {**saved, 'already_exists': True}
        facts = facts_for(observation)
        title, body = request_article(facts, key, model)
        article = {'id': next(_ids), 'region_id': region_id, 'region': observation['region_name'],
                   'temp': facts['temperature'], 'weather_status': facts['weather'],
                   'warning_type': '미확인', 'news_title': '[AI 초안] ' + title,
                   'news_content': article_content(facts, body, model),
                   'created_at': datetime.now(timezone.utc).isoformat()}
        _news[region_id] = article
        return {**article, 'already_exists': False}
