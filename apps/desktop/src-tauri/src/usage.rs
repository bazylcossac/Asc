use crate::chat::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Tokens and estimated cost of one reply. `input_tokens` includes cached input.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Usage {
    pub input_tokens: u64,
    pub cached_tokens: u64,
    pub output_tokens: u64,
    pub cost_usd: Option<f64>,
    pub context_tokens: Option<u64>,
    pub context_window: Option<u64>,
    pub duration_ms: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limit {
    pub label: String,
    pub used_percent: f64,
    pub window_minutes: Option<u64>,
    /// Unix seconds from Codex, an ISO 8601 string from Claude Code.
    pub resets_at: Value,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    /// Full model name behind an alias such as `opus`.
    pub resolved: String,
    pub name: String,
    pub description: String,
    pub efforts: Vec<String>,
    pub default_effort: Option<String>,
    pub is_default: bool,
    pub older: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    #[serde(flatten)]
    pub connection: Connection,
    pub email: Option<String>,
    pub version: Option<String>,
    pub models: Vec<Model>,
    /// `None` when the provider did not report limits.
    pub limits: Option<Vec<Limit>>,
    /// The provider says the included usage is exhausted.
    pub exhausted: bool,
}

impl From<Connection> for Status {
    fn from(connection: Connection) -> Self {
        Self {
            connection,
            email: None,
            version: None,
            models: Vec::new(),
            limits: None,
            exhausted: false,
        }
    }
}

pub fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

pub fn strings<'a>(values: &'a Value, read: impl Fn(&'a Value) -> &'a Value) -> Vec<String> {
    values
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|value| read(value).as_str().map(str::to_owned))
        .collect()
}
