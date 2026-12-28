//! The language of the menu, of notifications and of the page that ends a sign-in. The rest of
//! the texts are in `ui/lang`. The page picks the language, because it knows the choice in the
//! settings.

use crate::{app_icon::TRAY_ID, store::Store};
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem},
    AppHandle, Emitter, Manager, WebviewWindow, Wry,
};

/// The same list as in `ui/i18n.js`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    #[default]
    En,
    De,
    Es,
    Fr,
    Pl,
    Ja,
    Zh,
}

pub struct Texts {
    capture: &'static str,
    quick: &'static str,
    open: &'static str,
    quit: &'static str,
    pub signed_in: &'static str,
    pub sign_in_failed: &'static str,
    /// The title of a thread without a question.
    pub screenshot: &'static str,
    pub reply_ready: &'static str,
    pub reply_failed: &'static str,
    pub question: &'static str,
    /// Asks the model to go on with a reply that a limit interrupted.
    pub continue_reply: &'static str,
}

impl Language {
    pub fn texts(self) -> Texts {
        match self {
            Self::En => Texts {
                capture: "Capture a region",
                quick: "Quick chat",
                open: "Open Asc Desktop",
                quit: "Quit Asc",
                signed_in: "You are signed in. Return to Asc Desktop.",
                sign_in_failed: "Sign-in did not finish. Return to Asc Desktop and try again.",
                screenshot: "Screenshot",
                reply_ready: "The reply is ready.",
                reply_failed: "The reply did not finish.",
                question: "Your answer is needed.",
                continue_reply: "Continue where you stopped. A usage limit interrupted your reply, so first check what is already done and do not repeat it.",
            },
            Self::De => Texts {
                capture: "Bereich aufnehmen",
                quick: "Schneller Chat",
                open: "Asc Desktop öffnen",
                quit: "Asc beenden",
                signed_in: "Du bist angemeldet. Kehre zu Asc Desktop zurück.",
                sign_in_failed: "Die Anmeldung wurde nicht abgeschlossen. Kehre zu Asc Desktop zurück und versuche es erneut.",
                screenshot: "Screenshot",
                reply_ready: "Die Antwort ist fertig.",
                reply_failed: "Die Antwort wurde nicht fertig.",
                question: "Deine Antwort wird gebraucht.",
                continue_reply: "Mach dort weiter, wo du aufgehört hast. Ein Nutzungslimit hat deine Antwort unterbrochen. Prüfe deshalb zuerst, was schon erledigt ist, und wiederhole es nicht.",
            },
            Self::Es => Texts {
                capture: "Capturar una zona",
                quick: "Chat rápido",
                open: "Abrir Asc Desktop",
                quit: "Salir de Asc",
                signed_in: "Has iniciado sesión. Vuelve a Asc Desktop.",
                sign_in_failed: "No se completó el inicio de sesión. Vuelve a Asc Desktop e inténtalo de nuevo.",
                screenshot: "Captura de pantalla",
                reply_ready: "La respuesta está lista.",
                reply_failed: "La respuesta no terminó.",
                question: "Se necesita tu respuesta.",
                continue_reply: "Continúa donde te quedaste. Un límite de uso interrumpió tu respuesta, así que comprueba primero lo que ya está hecho y no lo repitas.",
            },
            Self::Fr => Texts {
                capture: "Capturer une zone",
                quick: "Discussion rapide",
                open: "Ouvrir Asc Desktop",
                quit: "Quitter Asc",
                signed_in: "Connexion réussie. Retournez dans Asc Desktop.",
                sign_in_failed: "La connexion n’a pas abouti. Retournez dans Asc Desktop et réessayez.",
                screenshot: "Capture d’écran",
                reply_ready: "La réponse est prête.",
                reply_failed: "La réponse n’est pas terminée.",
                question: "Votre réponse est attendue.",
                continue_reply: "Reprends là où tu t’es arrêté. Une limite d’utilisation a interrompu ta réponse : vérifie d’abord ce qui est déjà fait et ne le répète pas.",
            },
            Self::Pl => Texts {
                capture: "Zaznacz fragment ekranu",
                quick: "Szybki czat",
                open: "Otwórz Asc Desktop",
                quit: "Zakończ Asc",
                signed_in: "Zalogowano. Wróć do Asc Desktop.",
                sign_in_failed: "Logowanie nie zostało dokończone. Wróć do Asc Desktop i spróbuj ponownie.",
                screenshot: "Zrzut ekranu",
                reply_ready: "Odpowiedź jest gotowa.",
                reply_failed: "Odpowiedź nie została dokończona.",
                question: "Potrzebna jest Twoja odpowiedź.",
                continue_reply: "Kontynuuj od miejsca, w którym przerwano. Limit użycia zatrzymał Twoją odpowiedź, więc najpierw sprawdź, co jest już zrobione, i nie powtarzaj tego.",
            },
            Self::Ja => Texts {
                capture: "範囲をキャプチャ",
                quick: "クイックチャット",
                open: "Asc Desktop を開く",
                quit: "Asc を終了",
                signed_in: "サインインしました。Asc Desktop に戻ってください。",
                sign_in_failed: "サインインが完了しませんでした。Asc Desktop に戻って、もう一度お試しください。",
                screenshot: "スクリーンショット",
                reply_ready: "返信が届きました。",
                reply_failed: "返信は完了しませんでした。",
                question: "回答が必要です。",
                continue_reply: "中断したところから続けてください。使用量の上限で返信が中断されたため、まず完了済みの作業を確認し、同じ作業を繰り返さないでください。",
            },
            Self::Zh => Texts {
                capture: "截取区域",
                quick: "快速聊天",
                open: "打开 Asc Desktop",
                quit: "退出 Asc",
                signed_in: "已登录。请返回 Asc Desktop。",
                sign_in_failed: "登录未完成。请返回 Asc Desktop 重试。",
                screenshot: "截图",
                reply_ready: "回复已就绪。",
                reply_failed: "回复未完成。",
                question: "需要你的回答。",
                continue_reply: "请从中断的地方继续。用量上限中断了你的回复，请先检查已经完成的部分，不要重复。",
            },
        }
    }

    /// The menu of the Asc icon. `setup` in `main.rs` handles its clicks.
    pub fn menu(self, app: &AppHandle) -> tauri::Result<Menu<Wry>> {
        let texts = self.texts();
        let item = |id, text| MenuItem::with_id(app, id, text, true, None::<&str>);
        Menu::with_items(
            app,
            &[
                &item("capture", texts.capture)?,
                &item("quick", texts.quick)?,
                &item("open", texts.open)?,
                &item("quit", texts.quit)?,
            ],
        )
    }
}

/// Every page reports its language when it loads. A change goes on to the menu and to the other
/// windows, which load again when they show another one.
#[tauri::command(async)]
pub fn set_language(window: WebviewWindow, language: Language) -> Result<(), String> {
    crate::chat::require_chat(&window)?;
    let app = window.app_handle();
    let store = app.state::<Store>();
    if store.settings()?.language == language {
        return Ok(());
    }
    store.update(|data| {
        data.settings.language = language;
        Ok(())
    })?;
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let menu = language.menu(app).map_err(|error| error.to_string())?;
        tray.set_menu(Some(menu))
            .map_err(|error| error.to_string())?;
    }
    for (label, other) in app.webview_windows() {
        if label != window.label() && crate::chat::require_chat(&other).is_ok() {
            app.emit_to(&label, "asc:language", language)
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_names_that_the_page_sends() {
        for (name, language) in [
            ("en", Language::En),
            ("ja", Language::Ja),
            ("zh", Language::Zh),
        ] {
            let read: Language = serde_json::from_str(&format!("\"{name}\"")).unwrap();
            assert_eq!(read, language);
        }
        assert!(serde_json::from_str::<Language>("\"xx\"").is_err());
    }
}
