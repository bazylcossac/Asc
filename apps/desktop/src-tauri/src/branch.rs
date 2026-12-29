//! Where a turn goes on from in the session of a CLI.
//!
//! A branch is a new session with a copy of an earlier one, whole or up to a place in it. The
//! model of the branch never sees what came after that place, and the old session stays as it
//! was. Codex does it with `thread/fork` and Claude Code with `--fork-session`. Both keep the
//! names of the copied places, so a branch can be branched again.

use crate::store::Message;

/// The error of a turn whose branch the provider refused, before the model got anything. The
/// session can be gone, or shortened by the provider.
pub const LOST: &str = "The session of this thread has no such place.";

#[derive(Clone, Debug, Default, PartialEq)]
pub enum Start {
    #[default]
    New,
    /// The same session goes on.
    Resume(String),
    Branch {
        session: String,
        /// The last thing the branch has: a turn of Codex or a message of Claude Code. `None`
        /// copies the whole session.
        at: Option<String>,
    },
}

impl Start {
    /// Goes on after these messages and forgets what came later in the session. `None` when no
    /// place is known, as in threads from before Asc noted them.
    pub fn after(session: Option<String>, kept: &[Message]) -> Option<Self> {
        if kept.is_empty() {
            return Some(Self::New);
        }
        // A question without a place never reached the model.
        let mut known = kept.iter().rev();
        let last = known.find(|message| message.role != "user" || message.position.is_some())?;
        Some(Self::Branch {
            session: session?,
            at: Some(last.position.clone()?),
        })
    }

    pub fn is_branch(&self) -> bool {
        matches!(self, Self::Branch { .. })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(role: &str, position: Option<&str>) -> Message {
        Message {
            role: role.into(),
            position: position.map(str::to_owned),
            ..Default::default()
        }
    }

    #[test]
    fn a_branch_begins_after_the_last_known_place() {
        let session = || Some("session".to_owned());
        let at = |place: &str| {
            Some(Start::Branch {
                session: "session".into(),
                at: Some(place.into()),
            })
        };
        let mut kept = vec![message("user", None), message("assistant", Some("one"))];
        assert_eq!(Start::after(session(), &kept), at("one"));
        // The model never got this question.
        kept.push(message("user", None));
        assert_eq!(Start::after(session(), &kept), at("one"));
        kept.push(message("user", Some("two")));
        assert_eq!(Start::after(session(), &kept), at("two"));
        // Nobody knows where this reply ends, and an earlier place would forget it.
        kept.push(message("assistant", None));
        assert_eq!(Start::after(session(), &kept), None);
        assert_eq!(Start::after(None, &kept[..2]), None);
        assert_eq!(Start::after(session(), &kept[..1]), None);
        assert_eq!(Start::after(session(), &[]), Some(Start::New));
    }
}
