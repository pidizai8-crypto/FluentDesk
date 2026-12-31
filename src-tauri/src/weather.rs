use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyForecastItem {
    pub date: String,
    pub temp_max: f64,
    pub temp_min: f64,
    pub weather_code: i32,
    pub scene: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherData {
    pub city: String,
    pub region: String,
    pub country: String,
    pub lat: f64,
    pub lon: f64,
    pub temperature: f64,
    pub apparent_temperature: f64,
    pub humidity: i32,
    pub wind_speed: f64,
    pub precipitation: f64,
    pub weather_code: i32,
    pub is_day: bool,
    pub scene: String,
    pub label: String,
    pub temp_max: f64,
    pub temp_min: f64,
    pub daily: Vec<DailyForecastItem>,
    pub updated_at: u64,
    pub source: String,
}

struct GeoLocation {
    city: String,
    region: String,
    country: String,
    lat: f64,
    lon: f64,
    source: String,
}

fn curl_get(url: &str, timeout_secs: u32) -> Result<String, String> {
    #[cfg(windows)]
    let mut cmd = Command::new("curl.exe");
    #[cfg(not(windows))]
    let mut cmd = Command::new("curl");
    cmd.args([
        "-sS",
        "-L",
        "-m",
        &timeout_secs.to_string(),
        "-H",
        "User-Agent: FluentDesk/1.0",
        url,
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd.output().map_err(|e| format!("curl 启动失败: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "请求失败: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

fn url_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 3);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn geocode_city(city: &str, fallback_region: &str, fallback_country: &str) -> Option<GeoLocation> {
    let encoded = url_encode(city.trim());
    let url = format!(
        "https://geocoding-api.open-meteo.com/v1/search?name={}&count=1&language=zh&format=json",
        encoded
    );
    let body = curl_get(&url, 6).ok()?;
    let json: Value = serde_json::from_str(&body).ok()?;
    let first = json.get("results")?.as_array()?.first()?;
    let lat = first.get("latitude")?.as_f64()?;
    let lon = first.get("longitude")?.as_f64()?;
    let resolved_name = first
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or(city)
        .to_string();
    let admin1 = first
        .get("admin1")
        .and_then(|v| v.as_str())
        .unwrap_or(fallback_region)
        .to_string();
    let country = first
        .get("country")
        .and_then(|v| v.as_str())
        .unwrap_or(fallback_country)
        .to_string();

    Some(GeoLocation {
        city: resolved_name,
        region: admin1,
        country,
        lat,
        lon,
        source: "open-meteo-geo".to_string(),
    })
}

fn detect_location_by_ip() -> Result<GeoLocation, String> {
    // 1. Try ipip.net first (direct route in China even when split-tunnel VPN/proxy is active)
    if let Ok(body) = curl_get("https://myip.ipip.net/json", 4) {
        if let Ok(json) = serde_json::from_str::<Value>(&body) {
            if json.get("ret").and_then(|v| v.as_str()) == Some("ok") {
                if let Some(arr) = json
                    .get("data")
                    .and_then(|d| d.get("location"))
                    .and_then(|l| l.as_array())
                {
                    let country = arr.first().and_then(|v| v.as_str()).unwrap_or("").trim();
                    let region = arr.get(1).and_then(|v| v.as_str()).unwrap_or("").trim();
                    let city = arr.get(2).and_then(|v| v.as_str()).unwrap_or("").trim();
                    let query = if !city.is_empty() {
                        city
                    } else if !region.is_empty() {
                        region
                    } else {
                        ""
                    };
                    if !query.is_empty() {
                        if let Some(mut geo) = geocode_city(query, region, country) {
                            geo.source = "ip-direct".to_string();
                            return Ok(geo);
                        }
                    }
                }
            }
        }
    }

    // 2. Fallback to ip-api.com (returns Chinese city names + exact coordinates directly)
    if let Ok(body) = curl_get("http://ip-api.com/json/?lang=zh-CN", 5) {
        if let Ok(json) = serde_json::from_str::<Value>(&body) {
            if json.get("status").and_then(|v| v.as_str()) == Some("success") {
                if let (Some(lat), Some(lon)) = (
                    json.get("lat").and_then(|v| v.as_f64()),
                    json.get("lon").and_then(|v| v.as_f64()),
                ) {
                    let city = json
                        .get("city")
                        .and_then(|v| v.as_str())
                        .unwrap_or("未知城市")
                        .to_string();
                    let region = json
                        .get("regionName")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let country = json
                        .get("country")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    return Ok(GeoLocation {
                        city,
                        region,
                        country,
                        lat,
                        lon,
                        source: "ip-api".to_string(),
                    });
                }
            }
        }
    }

    // 3. Fallback to ipwho.is
    if let Ok(body) = curl_get("https://ipwho.is/", 5) {
        if let Ok(json) = serde_json::from_str::<Value>(&body) {
            if json.get("success").and_then(|v| v.as_bool()) == Some(true) {
                if let (Some(lat), Some(lon)) = (
                    json.get("latitude").and_then(|v| v.as_f64()),
                    json.get("longitude").and_then(|v| v.as_f64()),
                ) {
                    return Ok(GeoLocation {
                        city: json
                            .get("city")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Unknown")
                            .to_string(),
                        region: json
                            .get("region")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        country: json
                            .get("country")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        lat,
                        lon,
                        source: "ipwho".to_string(),
                    });
                }
            }
        }
    }

    Err("无法通过 IP 获取所在地区，请检查网络连接或手动输入城市".to_string())
}

pub fn wmo_to_scene_and_label(code: i32) -> (&'static str, &'static str) {
    match code {
        0 => ("clear", "晴朗"),
        1 => ("partly_cloudy", "晴间少云"),
        2 => ("partly_cloudy", "多云"),
        3 => ("cloudy", "阴天"),
        45 | 48 => ("fog", "雾霭"),
        51 | 53 | 55 => ("rain", "毛毛雨"),
        56 | 57 => ("rain", "冻毛毛雨"),
        61 => ("rain", "小雨"),
        63 => ("rain", "中雨"),
        65 => ("rain", "大雨"),
        66 | 67 => ("rain", "冻雨"),
        71 => ("snow", "小雪"),
        73 => ("snow", "中雪"),
        75 => ("snow", "大雪"),
        77 => ("snow", "冰粒雪"),
        80 => ("rain", "阵雨"),
        81 | 82 => ("rain", "强阵雨"),
        85 | 86 => ("snow", "阵雪"),
        95 => ("storm", "雷阵雨"),
        96 | 99 => ("storm", "强雷暴"),
        _ => ("partly_cloudy", "多云"),
    }
}

pub fn fetch_live_weather(custom_city: Option<String>) -> Result<WeatherData, String> {
    let geo = match custom_city.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(city_name) => geocode_city(city_name, "", "")
            .ok_or_else(|| format!("未找到城市「{}」", city_name))?,
        None => detect_location_by_ip()?,
    };

    let url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={:.4}&longitude={:.4}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=auto&forecast_days=3",
        geo.lat, geo.lon
    );

    let body = curl_get(&url, 8)?;
    let json: Value = serde_json::from_str(&body).map_err(|e| format!("解析天气数据失败: {}", e))?;
    let cur = json.get("current").ok_or("缺少实时天气字段")?;

    let temperature = cur.get("temperature_2m").and_then(|v| v.as_f64()).unwrap_or(18.0);
    let apparent_temperature = cur
        .get("apparent_temperature")
        .and_then(|v| v.as_f64())
        .unwrap_or(temperature);
    let humidity = cur
        .get("relative_humidity_2m")
        .and_then(|v| v.as_i64())
        .unwrap_or(50) as i32;
    let wind_speed = cur.get("wind_speed_10m").and_then(|v| v.as_f64()).unwrap_or(6.0);
    let precipitation = cur.get("precipitation").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let weather_code = cur.get("weather_code").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
    let is_day = cur.get("is_day").and_then(|v| v.as_i64()).unwrap_or(1) != 0;

    let (scene, label) = wmo_to_scene_and_label(weather_code);

    let mut daily_list = Vec::new();
    if let Some(daily) = json.get("daily") {
        let times = daily.get("time").and_then(|v| v.as_array());
        let maxs = daily.get("temperature_2m_max").and_then(|v| v.as_array());
        let mins = daily.get("temperature_2m_min").and_then(|v| v.as_array());
        let codes = daily.get("weather_code").and_then(|v| v.as_array());

        if let (Some(ts), Some(mxs), Some(mns), Some(cds)) = (times, maxs, mins, codes) {
            let len = ts.len().min(mxs.len()).min(mns.len()).min(cds.len());
            for i in 0..len {
                let d_code = cds[i].as_i64().unwrap_or(0) as i32;
                let (d_scene, d_label) = wmo_to_scene_and_label(d_code);
                daily_list.push(DailyForecastItem {
                    date: ts[i].as_str().unwrap_or("").to_string(),
                    temp_max: mxs[i].as_f64().unwrap_or(temperature),
                    temp_min: mns[i].as_f64().unwrap_or(temperature),
                    weather_code: d_code,
                    scene: d_scene.to_string(),
                    label: d_label.to_string(),
                });
            }
        }
    }

    let temp_max = daily_list
        .first()
        .map(|d| d.temp_max)
        .unwrap_or(temperature + 3.0);
    let temp_min = daily_list
        .first()
        .map(|d| d.temp_min)
        .unwrap_or(temperature - 3.0);

    let updated_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    Ok(WeatherData {
        city: geo.city,
        region: geo.region,
        country: geo.country,
        lat: geo.lat,
        lon: geo.lon,
        temperature,
        apparent_temperature,
        humidity,
        wind_speed,
        precipitation,
        weather_code,
        is_day,
        scene: scene.to_string(),
        label: label.to_string(),
        temp_max,
        temp_min,
        daily: daily_list,
        updated_at,
        source: geo.source,
    })
}
