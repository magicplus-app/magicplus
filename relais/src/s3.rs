//! Client S3 minimal compatible Garage / MinIO / R2 (signature AWS SigV4).
//!
//! Activé dès que `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` et `S3_SECRET_ACCESS_KEY`
//! sont définis. Les clés d'objets ne contiennent que des paquets déjà chiffrés de bout en bout.

use anyhow::{anyhow, bail, Context, Result};
use hmac::{Hmac, Mac};
use reqwest::{header, Client, Method, Response, Url};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone)]
pub struct S3Config {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub force_path_style: bool,
}

impl S3Config {
    pub fn from_env() -> Option<Self> {
        let endpoint = std::env::var("S3_ENDPOINT").ok()?.trim().trim_end_matches('/').to_string();
        let bucket = std::env::var("S3_BUCKET").ok()?.trim().to_string();
        let access_key_id = std::env::var("S3_ACCESS_KEY_ID").ok()?.trim().to_string();
        let secret_access_key = std::env::var("S3_SECRET_ACCESS_KEY").ok()?.trim().to_string();
        if endpoint.is_empty() || bucket.is_empty() || access_key_id.is_empty() || secret_access_key.is_empty() {
            return None;
        }
        let region = std::env::var("S3_REGION").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| "garage".into());
        let force_path_style = std::env::var("S3_FORCE_PATH_STYLE")
            .ok()
            .map(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "0" | "false" | "no"))
            .unwrap_or(true);
        Some(Self { endpoint, region, bucket, access_key_id, secret_access_key, force_path_style })
    }

    /// Configuration du bucket S3 **public** servant de CDN (ex. `magicplus-assets`).
    /// Retourne `(config, public_base_url)`.
    pub fn assets_from_env() -> Option<(Self, String)> {
        let endpoint = std::env::var("ASSETS_S3_ENDPOINT")
            .ok()
            .or_else(|| std::env::var("S3_ENDPOINT").ok())?
            .trim()
            .trim_end_matches('/')
            .to_string();
        let bucket = std::env::var("ASSETS_S3_BUCKET").ok()?.trim().to_string();
        let access_key_id = std::env::var("ASSETS_S3_ACCESS_KEY_ID").ok()?.trim().to_string();
        let secret_access_key = std::env::var("ASSETS_S3_SECRET_ACCESS_KEY").ok()?.trim().to_string();
        let public_url = std::env::var("ASSETS_PUBLIC_URL")
            .ok()?
            .trim()
            .trim_end_matches('/')
            .to_string();
        if endpoint.is_empty()
            || bucket.is_empty()
            || access_key_id.is_empty()
            || secret_access_key.is_empty()
            || public_url.is_empty()
        {
            return None;
        }
        let region = std::env::var("ASSETS_S3_REGION")
            .ok()
            .or_else(|| std::env::var("S3_REGION").ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "garage".into());
        let force_path_style = std::env::var("ASSETS_S3_FORCE_PATH_STYLE")
            .ok()
            .map(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "0" | "false" | "no"))
            .unwrap_or(true);
        Some((
            Self { endpoint, region, bucket, access_key_id, secret_access_key, force_path_style },
            public_url,
        ))
    }
}

#[derive(Clone)]
pub struct S3Client {
    config: S3Config,
    http: Client,
    host_header: String,
    base_url: Url,
}

impl S3Client {
    pub fn new(config: S3Config) -> Result<Self> {
        let base_url = Url::parse(&config.endpoint).with_context(|| format!("S3_ENDPOINT invalide : {}", config.endpoint))?;
        let host = base_url.host_str().ok_or_else(|| anyhow!("hôte S3 manquant"))?;
        let host_header = if config.force_path_style {
            match base_url.port() {
                Some(port) => format!("{host}:{port}"),
                None => host.to_string(),
            }
        } else {
            match base_url.port() {
                Some(port) => format!("{}.{host}:{port}", config.bucket),
                None => format!("{}.{host}", config.bucket),
            }
        };
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(120))
            .build()
            .context("initialisation client HTTP S3")?;
        Ok(Self { config, http, host_header, base_url })
    }

    pub fn bucket(&self) -> &str {
        &self.config.bucket
    }

    fn canonical_path(&self, key: &str) -> String {
        let key = key.trim_start_matches('/');
        let mut segments = Vec::new();
        if self.config.force_path_style {
            segments.push(encode_uri_segment(&self.config.bucket));
        }
        for segment in key.split('/') {
            if !segment.is_empty() {
                segments.push(encode_uri_segment(segment));
            }
        }
        format!("/{}", segments.join("/"))
    }

    fn build_url(&self, canonical_path: &str, canonical_query: &str) -> String {
        let scheme = self.base_url.scheme();
        if canonical_query.is_empty() {
            format!("{scheme}://{}{canonical_path}", self.host_header)
        } else {
            format!("{scheme}://{}{canonical_path}?{canonical_query}", self.host_header)
        }
    }

    async fn send_signed(
        &self,
        method: Method,
        key: &str,
        query: &[(&str, &str)],
        content_type: Option<&str>,
        cache_control: Option<&str>,
        body: Vec<u8>,
    ) -> Result<Response> {
        let canonical_path = self.canonical_path(key);
        let mut sorted_query: Vec<(String, String)> =
            query.iter().map(|(k, v)| (encode_uri_segment(k), encode_uri_segment(v))).collect();
        sorted_query.sort();
        let canonical_query = sorted_query.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");

        let (amz_date, date_stamp) = utc_now_sigv4();
        let payload_hash = sha256_hex(&body);

        let mut signed_headers_list = vec![
            ("host".to_string(), self.host_header.clone()),
            ("x-amz-content-sha256".to_string(), payload_hash.clone()),
            ("x-amz-date".to_string(), amz_date.clone()),
        ];
        if let Some(cc) = cache_control {
            signed_headers_list.push(("cache-control".to_string(), cc.to_string()));
        }
        if let Some(ct) = content_type {
            signed_headers_list.push(("content-type".to_string(), ct.to_string()));
        }
        signed_headers_list.sort_by(|a, b| a.0.cmp(&b.0));

        let canonical_headers =
            signed_headers_list.iter().map(|(k, v)| format!("{k}:{}\n", v.trim())).collect::<String>();
        let signed_headers = signed_headers_list.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(";");

        let canonical_request = format!(
            "{}\n{}\n{}\n{}\n{}\n{}",
            method.as_str(),
            canonical_path,
            canonical_query,
            canonical_headers,
            signed_headers,
            payload_hash
        );

        let scope = format!("{date_stamp}/{}/s3/aws4_request", self.config.region);
        let string_to_sign = format!(
            "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
            sha256_hex(canonical_request.as_bytes())
        );

        let k_date = hmac_sha256(format!("AWS4{}", self.config.secret_access_key).as_bytes(), date_stamp.as_bytes());
        let k_region = hmac_sha256(&k_date, self.config.region.as_bytes());
        let k_service = hmac_sha256(&k_region, b"s3");
        let k_signing = hmac_sha256(&k_service, b"aws4_request");
        let signature = hex_lower(&hmac_sha256(&k_signing, string_to_sign.as_bytes()));

        let authorization = format!(
            "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}",
            self.config.access_key_id
        );

        let url = self.build_url(&canonical_path, &canonical_query);
        let mut req = self
            .http
            .request(method, url)
            .header(header::HOST, &self.host_header)
            .header("x-amz-date", &amz_date)
            .header("x-amz-content-sha256", &payload_hash)
            .header(header::AUTHORIZATION, authorization);
        if let Some(cc) = cache_control {
            req = req.header(header::CACHE_CONTROL, cc);
        }
        if let Some(ct) = content_type {
            req = req.header(header::CONTENT_TYPE, ct);
        }
        if !body.is_empty() {
            req = req.body(body);
        }
        req.send().await.context("requête S3 échouée")
    }

    pub async fn put_object(&self, key: &str, data: Vec<u8>, content_type: &str) -> Result<()> {
        self.put_object_cached(key, data, content_type, None).await
    }

    pub async fn put_object_cached(
        &self,
        key: &str,
        data: Vec<u8>,
        content_type: &str,
        cache_control: Option<&str>,
    ) -> Result<()> {
        let resp = self
            .send_signed(Method::PUT, key, &[], Some(content_type), cache_control, data)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            bail!("S3 PUT {key} ({status}) : {text}");
        }
        Ok(())
    }

    pub async fn get_object_bytes(&self, key: &str) -> Result<Vec<u8>> {
        let resp = self.send_signed(Method::GET, key, &[], None, None, Vec::new()).await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            bail!("S3 GET {key} ({status}) : {text}");
        }
        Ok(resp.bytes().await.context("lecture corps S3")?.to_vec())
    }

    pub async fn get_object_stream(&self, key: &str) -> Result<Response> {
        let resp = self.send_signed(Method::GET, key, &[], None, None, Vec::new()).await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            bail!("S3 GET stream {key} ({status}) : {text}");
        }
        Ok(resp)
    }

    pub async fn delete_object(&self, key: &str) -> Result<()> {
        let resp = self.send_signed(Method::DELETE, key, &[], None, None, Vec::new()).await?;
        let status = resp.status();
        if !status.is_success() && status.as_u16() != 404 {
            let text = resp.text().await.unwrap_or_default();
            bail!("S3 DELETE {key} ({status}) : {text}");
        }
        Ok(())
    }

    pub async fn create_multipart_upload(&self, key: &str, content_type: &str) -> Result<String> {
        let resp = self
            .send_signed(Method::POST, key, &[("uploads", "")], Some(content_type), None, Vec::new())
            .await?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            bail!("S3 CreateMultipartUpload {key} ({status}) : {text}");
        }
        extract_xml_tag(&text, "UploadId").ok_or_else(|| anyhow!("UploadId absent de la réponse S3 : {text}"))
    }

    pub async fn upload_part(&self, key: &str, upload_id: &str, part_number: u32, data: Vec<u8>) -> Result<String> {
        let pn = part_number.to_string();
        let resp = self
            .send_signed(
                Method::PUT,
                key,
                &[("partNumber", pn.as_str()), ("uploadId", upload_id)],
                Some("application/octet-stream"),
                None,
                data,
            )
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            bail!("S3 UploadPart {key} #{part_number} ({status}) : {text}");
        }
        let etag = resp
            .headers()
            .get(header::ETAG)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| anyhow!("ETag absent de la réponse S3 UploadPart"))?
            .to_string();
        Ok(etag)
    }

    pub async fn complete_multipart_upload(&self, key: &str, upload_id: &str, parts: &[(u32, String)]) -> Result<()> {
        let mut xml = String::from("<CompleteMultipartUpload>");
        for (number, etag) in parts {
            let clean = etag.trim_matches('"');
            xml.push_str(&format!("<Part><PartNumber>{number}</PartNumber><ETag>\"{clean}\"</ETag></Part>"));
        }
        xml.push_str("</CompleteMultipartUpload>");
        let resp = self
            .send_signed(
                Method::POST,
                key,
                &[("uploadId", upload_id)],
                Some("application/xml"),
                None,
                xml.into_bytes(),
            )
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            bail!("S3 CompleteMultipartUpload {key} ({status}) : {text}");
        }
        Ok(())
    }

    pub async fn abort_multipart_upload(&self, key: &str, upload_id: &str) -> Result<()> {
        let resp = self
            .send_signed(Method::DELETE, key, &[("uploadId", upload_id)], None, None, Vec::new())
            .await?;
        let status = resp.status();
        if !status.is_success() && status.as_u16() != 404 {
            let text = resp.text().await.unwrap_or_default();
            bail!("S3 AbortMultipartUpload {key} ({status}) : {text}");
        }
        Ok(())
    }
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(key).expect("clé HMAC");
    mac.update(data);
    mac.finalize().into_bytes().into()
}

fn sha256_hex(data: &[u8]) -> String {
    hex_lower(&Sha256::digest(data))
}

fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

/// Encodage RFC 3986 strict requis par AWS SigV4.
fn encode_uri_segment(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = start + xml[start..].find(&close)?;
    Some(xml[start..end].trim().to_string())
}

/// Date UTC au format SigV4 : (`YYYYMMDDTHHMMSSZ`, `YYYYMMDD`).
fn utc_now_sigv4() -> (String, String) {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
    let days = secs.div_euclid(86_400);
    let secs_of_day = secs.rem_euclid(86_400);
    let hour = secs_of_day / 3600;
    let min = (secs_of_day % 3600) / 60;
    let sec = secs_of_day % 60;
    // Algorithme de Howard Hinnant (civil_from_days).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = y + if m <= 2 { 1 } else { 0 };
    let date = format!("{y:04}{m:02}{d:02}");
    let datetime = format!("{date}T{hour:02}{min:02}{sec:02}Z");
    (datetime, date)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_xml_tag() {
        let xml = "<InitiateMultipartUploadResult><UploadId>abc-123</UploadId></InitiateMultipartUploadResult>";
        assert_eq!(extract_xml_tag(xml, "UploadId").as_deref(), Some("abc-123"));
    }

    #[test]
    fn encodes_sigv4_segments() {
        assert_eq!(encode_uri_segment("blobs/a b~c_1-2.bin"), "blobs%2Fa%20b~c_1-2.bin");
    }
}
