-- 날씨 뉴스 앱용 클라우드 DB 준비 (기존 데이터는 지우지 않음)
CREATE DATABASE IF NOT EXISTS weather_korea CHARACTER SET utf8mb4;
USE weather_korea;

CREATE TABLE IF NOT EXISTS region (
  region_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  city_code VARCHAR(50) NOT NULL UNIQUE,
  region_name VARCHAR(50) NOT NULL
);

INSERT IGNORE INTO region (region_id, city_code, region_name) VALUES
(1, 'seoul', '서울'),
(2, 'busan', '부산'),
(3, 'daegu', '대구'),
(4, 'incheon', '인천'),
(5, 'gwangju', '광주'),
(6, 'daejeon', '대전'),
(7, 'ulsan', '울산'),
(8, 'sejong', '세종'),
(9, 'gyeonggi', '경기'),
(10, 'gangwon', '강원'),
(11, 'chungbuk', '충북'),
(12, 'chungnam', '충남'),
(13, 'jeonbuk', '전북'),
(14, 'jeonnam', '전남'),
(15, 'gyeongbuk', '경북'),
(16, 'gyeongnam', '경남'),
(17, 'jeju', '제주');

CREATE TABLE IF NOT EXISTS weather_observation (
  observation_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  region_id BIGINT NOT NULL,
  temperature DECIMAL(5,2) NOT NULL,
  humidity INT NOT NULL,
  wind_speed DECIMAL(6,2) NOT NULL,
  precipitation DECIMAL(5,1) DEFAULT 0.0,
  weather_code INT NOT NULL DEFAULT 0,
  observed_at DATETIME NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_region_observed (region_id, observed_at),
  INDEX idx_observed_at (observed_at),
  CONSTRAINT fk_observation_region FOREIGN KEY (region_id) REFERENCES region(region_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS weather_event (
  event_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  observation_id BIGINT NOT NULL,
  region_id BIGINT NOT NULL,
  event_type VARCHAR(50) NOT NULL,
  severity_level VARCHAR(20) NOT NULL DEFAULT '주의',
  description TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_obs_event (observation_id, event_type),
  CONSTRAINT fk_event_observation FOREIGN KEY (observation_id) REFERENCES weather_observation(observation_id) ON DELETE CASCADE,
  CONSTRAINT fk_event_region FOREIGN KEY (region_id) REFERENCES region(region_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS weather_news (
  id INT AUTO_INCREMENT PRIMARY KEY,
  region_id BIGINT NOT NULL,
  temp DECIMAL(5,2),
  weather_status VARCHAR(50) NOT NULL,
  warning_type VARCHAR(100) DEFAULT '없음',
  news_title VARCHAR(255) NOT NULL,
  news_content TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_news_region FOREIGN KEY (region_id) REFERENCES region(region_id) ON DELETE CASCADE
);
