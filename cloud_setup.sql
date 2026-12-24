# DB 연결·저장·실패 복구를 한곳에서 처리하는 공통 코드입니다.
import os
from contextlib import contextmanager
import certifi
import pymysql
from dotenv import load_dotenv
load_dotenv()

# with db() as conn: 블록이 끝나면 아래 commit/rollback/close가 실행됩니다.
@contextmanager
def db():
    # 클라우드 DB는 DB_SSL=true로 암호화 연결을 사용합니다.
    ssl = dict(ssl_ca=certifi.where(), ssl_verify_cert=True, ssl_verify_identity=True) if os.getenv('DB_SSL','').lower()=='true' else {}
    conn = pymysql.connect(host=os.getenv('DB_HOST','localhost'), port=int(os.getenv('DB_PORT','3306')), user=os.getenv('DB_USER','root'), password=os.getenv('DB_PASSWORD',''), database=os.getenv('DB_NAME','weather_korea'), charset='utf8mb4', cursorclass=pymysql.cursors.DictCursor, connect_timeout=5, autocommit=False, **ssl)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

def query(sql, args=()):
    with db() as conn:
        with conn.cursor() as cur:
            cur.execute(sql,args)
            return cur.fetchall()
