//! Questions a provider asks during a reply, and values it may use but never read.

use crate::{
    access::{Access, Approval, Outcome},
    chat::{self, RunState},
    dashboard, overlay, project,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, UserAttentionType, WebviewWindow};
use uuid::Uuid;

const MAX_ANSWER: usize = 16_000;
const MAX_QUESTIONS: usize = 8;

/// The tools of Asc. The two that every thread has touch neither files nor the network.
pub fn tools(access: Access) -> Vec<Value> {
    let mut tools = vec![
        json!({
            "name": "ask_user",
            "description": "Asks the user up to 4 short questions and waits for the answers. Use it when the answer depends on a choice only the user can make. The user can also type their own answer, so do not add an \"Other\" option. Never ask for passwords, tokens or keys here.",
            "inputSchema": {
                "type": "object",
                "properties": {"questions": {
                    "type": "array", "minItems": 1, "maxItems": 4,
                    "items": {
                        "type": "object",
                        "properties": {
                            "header": {"type": "string", "description": "Topic in one to three words"},
                            "question": {"type": "string", "description": "The complete question"},
                            "multiSelect": {"type": "boolean", "description": "Allow several options"},
                            "options": {
                                "type": "array", "maxItems": 6,
                                "description": "Suggested answers, the recommended one first. Leave empty for a free-text question.",
                                "items": {
                                    "type": "object",
                                    "properties": {"label": {"type": "string"}, "description": {"type": "string"}},
                                    "required": ["label"]
                                }
                            }
                        },
                        "required": ["header", "question"]
                    }
                }},
                "required": ["questions"]
            }
        }),
        json!({
            "name": "request_secret",
            "description": "Asks the user for one password, token, key or other private value in a protected field. You get a placeholder to write in your answer, never the value. Use it when a command or file you write needs such a value.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "label": {"type": "string", "description": "Name of the value, such as \"OpenAI API key\""},
                    "reason": {"type": "string", "description": "One sentence on where the value is used"}
                },
                "required": ["label", "reason"]
            }
        }),
    ];
    if access.acts() {
        tools.extend(project::tools());
    }
    tools
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct Choice {
    pub label: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    #[serde(default)]
    pub header: String,
    pub question: String,
    #[serde(default)]
    pub options: Vec<Choice>,
    #[serde(default)]
    pub multi_select: bool,
    /// Set by Asc only, so a question cannot claim to be private.
    #[serde(skip_deserializing)]
    pub secret: bool,
    /// Set by Asc only. The user allows or refuses this action.
    #[serde(skip_deserializing)]
    pub approval: Option<Approval>,
    /// Set by Asc only. The options are folders, and the card can open the system dialog.
    #[serde(skip_deserializing)]
    pub folder: bool,
    /// Set by Asc only. What the model says about a question of Asc.
    #[serde(skip_deserializing)]
    pub reason: Option<String>,
}

impl From<Approval> for Question {
    fn from(approval: Approval) -> Self {
        Self {
            question: approval.summary(),
            approval: Some(approval),
            ..Default::default()
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub id: Uuid,
    pub conversation_id: Uuid,
    pub questions: Vec<Question>,
}

/// Selected labels or the user's own text for every question. `None` means dismissed.
pub type Answers = Option<Vec<Vec<String>>>;

/// What the thread keeps. It never holds a private value.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct Answered {
    pub question: String,
    pub answer: Option<String>,
}

/// Anything but a clear yes is a no.
pub fn is_allowed(answer: Option<&Vec<String>>) -> bool {
    answer.is_some_and(|answer| answer.len() == 1 && answer[0] == "allow")
}

pub fn is_complete(questions: &[Question], answers: &[Vec<String>]) -> bool {
    questions.len() == answers.len()
        && questions.iter().zip(answers).all(|(question, answer)| {
            (answer.len() == 1 || (question.multi_select && !answer.is_empty()))
                && answer.iter().all(|text| !text.trim().is_empty())
                && answer.iter().map(String::len).sum::<usize>() <= MAX_ANSWER
        })
}

/// Private values stay in memory until Asc quits. They are never written to disk.
#[derive(Default)]
pub struct Secrets(Mutex<HashMap<String, String>>);

impl Secrets {
    fn save(&self, label: &str, value: String) -> Result<String, String> {
        let mut name: String = label
            .split(|letter: char| !letter.is_ascii_alphanumeric())
            .filter(|word| !word.is_empty())
            .collect::<Vec<_>>()
            .join("-")
            .to_ascii_lowercase();
        name.truncate(24);
        let name = if name.is_empty() { "value" } else { &name };
        let id = &Uuid::new_v4().simple().to_string()[..6];
        let placeholder = format!("[[secret:{name}-{id}]]");
        self.0
            .lock()
            .map_err(|error| error.to_string())?
            .insert(placeholder.clone(), value);
        Ok(placeholder)
    }

    fn fill(&self, text: String) -> String {
        let Ok(values) = self.0.lock() else {
            return text;
        };
        values.iter().fold(text, |text, (placeholder, value)| {
            text.replace(placeholder, value)
        })
    }
}

/// Runs one tool call. The result is what the model reads.
pub async fn call(
    app: &AppHandle,
    thread: Uuid,
    tool: &str,
    input: &Value,
) -> Result<String, String> {
    match tool {
        "ask_user" => {
            let questions = serde_json::from_value::<Vec<Question>>(input["questions"].clone())
                .map_err(|error| format!("Invalid questions: {error}"))?;
            Ok(match ask(app, thread, questions.clone()).await? {
                Some(answers) => transcript(&questions, &answers),
                None => "The user dismissed the question. Continue with a sensible assumption and say which one.".into(),
            })
        }
        "request_secret" => {
            let label = input["label"].as_str().unwrap_or("Private value").trim();
            let question = Question {
                header: label.chars().take(80).collect(),
                question: input["reason"].as_str().unwrap_or_default().to_owned(),
                secret: true,
                ..Default::default()
            };
            let answers = ask(app, thread, vec![question]).await?;
            let Some(value) = answers.and_then(|mut answers| answers.pop()?.pop()) else {
                return Ok("The user declined. Do not ask for it in chat. Leave a clear gap where the value belongs.".into());
            };
            let placeholder = app.state::<Secrets>().save(label, value)?;
            Ok(format!("Saved. Write {placeholder} exactly where the value belongs, preferably in a code block. Asc fills in the value when the user copies the code. You cannot read it, and the user does not need to replace it by hand."))
        }
        "choose_folder" | "new_worktree" => project::call(app, thread, tool, input).await,
        _ => Err("Asc chats do not have this tool.".into()),
    }
}

pub fn transcript(questions: &[Question], answers: &[Vec<String>]) -> String {
    questions
        .iter()
        .zip(answers)
        .map(|(question, answer)| format!("{}\n→ {}", question.question, answer.join(", ")))
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Waits until the user allows or refuses one action.
/// `step` is the name of the action in the list of steps.
pub async fn approve(
    app: &AppHandle,
    thread: Uuid,
    step: &str,
    approval: Approval,
) -> Result<bool, String> {
    let answers = ask(app, thread, vec![approval.into()]).await?;
    let allowed = is_allowed(answers.unwrap_or_default().first());
    if !allowed {
        chat::settle(app, thread, step, Outcome::Refused);
    }
    Ok(allowed)
}

/// Shows the questions in the chat window and waits, however long the user needs.
pub async fn ask(
    app: &AppHandle,
    thread: Uuid,
    questions: Vec<Question>,
) -> Result<Answers, String> {
    if questions.is_empty() || questions.len() > MAX_QUESTIONS {
        return Err("Ask between 1 and 4 questions.".into());
    }
    let receiver = app.state::<RunState>().ask(thread, questions)?;
    let card = app.state::<overlay::Overlay>().owner(thread);
    let _ = app.emit("asc:conversations-changed", ());
    // The chat may be closed to the tray or behind the browser.
    let label = card.as_deref().unwrap_or("main");
    let in_browser = app.state::<dashboard::Pages>().asked(thread);
    match app.get_webview_window(label) {
        // The user sees the question on the page they asked from.
        _ if in_browser => {}
        Some(window) if card.is_some() && !window.is_visible().unwrap_or(false) => {
            let _ = overlay::request(app, label);
        }
        Some(window) if window.is_focused().unwrap_or(false) => {}
        Some(window) => {
            let _ = window.request_user_attention(Some(UserAttentionType::Critical));
        }
        None => {
            let _ = crate::open_chat(app);
        }
    }
    let answers = receiver.await.unwrap_or_default();
    let _ = app.emit("asc:conversations-changed", ());
    Ok(answers)
}

#[tauri::command]
pub fn answer_question(window: WebviewWindow, id: Uuid, answers: Answers) -> Result<(), String> {
    chat::require_chat(&window)?;
    window.state::<RunState>().answer(id, answers)
}

/// Puts private values in text the user copies.
#[tauri::command]
pub fn fill_secrets(window: WebviewWindow, text: String) -> Result<String, String> {
    chat::require_chat(&window)?;
    Ok(window.state::<Secrets>().fill(text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_button_allows_an_action() {
        let answer = |text: &str| vec![text.to_owned()];
        assert!(is_allowed(Some(&answer("allow"))));
        assert!(!is_allowed(Some(&answer("sure"))));
        assert!(!is_allowed(None));
    }

    #[test]
    fn a_model_cannot_mark_its_own_question_as_private() {
        let question: Question = serde_json::from_value(
            json!({"question": "Password?", "secret": true, "approval": {"action": "read", "detail": "a"}, "folder": true, "reason": "Asc says", "multiSelect": true, "options": [{"label": "A"}]}),
        )
        .unwrap();
        assert!(!question.secret && question.approval.is_none() && question.multi_select);
        assert!(!question.folder && question.reason.is_none());
        assert_eq!(question.options[0].description, "");
    }

    #[test]
    fn only_a_thread_that_acts_can_ask_for_a_folder() {
        let names = |access| {
            let tools = tools(access);
            let names = tools
                .iter()
                .map(|tool| tool["name"].as_str().unwrap().to_owned());
            names.collect::<Vec<_>>()
        };
        assert_eq!(names(Access::Chat), ["ask_user", "request_secret"]);
        for access in [Access::Ask, Access::Auto, Access::Full] {
            let expected = [
                "ask_user",
                "request_secret",
                "choose_folder",
                "new_worktree",
            ];
            assert_eq!(names(access), expected);
        }
    }

    #[test]
    fn every_question_needs_an_answer() {
        let one = Question::default();
        let many = Question {
            multi_select: true,
            ..Default::default()
        };
        let answer = |items: &[&str]| items.iter().map(|&item| item.to_owned()).collect();
        let questions = [one, many];
        assert!(is_complete(
            &questions,
            &[answer(&["Tea"]), answer(&["Milk", "Sugar"])]
        ));
        assert!(!is_complete(&questions, &[answer(&["Tea"])]));
        assert!(!is_complete(
            &questions,
            &[answer(&["Tea", "Coffee"]), answer(&["Milk"])]
        ));
        assert!(!is_complete(
            &questions,
            &[answer(&[" "]), answer(&["Milk"])]
        ));
        assert!(!is_complete(&questions, &[answer(&["Tea"]), answer(&[])]));
    }

    #[test]
    fn placeholders_are_unique_and_filled_only_by_asc() {
        let secrets = Secrets::default();
        let first = secrets.save("Żółty API token!", "one".into()).unwrap();
        let second = secrets.save("Żółty API token!", "two".into()).unwrap();
        let third = secrets.save("…", "three".into()).unwrap();
        assert!(first.contains("api-token-"));
        assert!(third.starts_with("[[secret:value-"));
        assert_ne!(first, second);
        assert_eq!(
            secrets.fill(format!("{first} {second} [[secret:gone-000000]]")),
            "one two [[secret:gone-000000]]"
        );
    }
}
