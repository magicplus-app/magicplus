#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod commands;
#[cfg(target_os = "windows")]
mod windows_fix;

use magicplus_core::{Config, Engine};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{Emitter, Manager};

static WINDOW_SHOWN: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn show_main_window(window: tauri::WebviewWindow, dark: Option<bool>) {
    if let Some(is_dark) = dark {
        let color = if is_dark {
            tauri::window::Color(11, 11, 11, 255)
        } else {
            tauri::window::Color(249, 249, 249, 255)
        };
        let _ = window.set_background_color(Some(color));
    }
    if !WINDOW_SHOWN.swap(true, Ordering::SeqCst) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn main() {
    let engine = Engine::start(Config::for_app()).expect("démarrage du moteur MagicPlus");
    let bg_engine = engine.clone();
    let shutdown_engine = engine.clone();

    let app = tauri::Builder::default()
        .manage(engine)
        .setup(move |app| {
            let handle = app.handle().clone();
            let mut last_chat_rev = 0_u64;
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_millis(150));
                let dirty = bg_engine.take_dirty();
                let chat_rev = bg_engine.chat_revision();
                if dirty || chat_rev != last_chat_rev {
                    last_chat_rev = chat_rev;
                    let _ = handle.emit("magicplus://dirty", ());
                }
            });
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_background_color(Some(tauri::window::Color(11, 11, 11, 255)));
                let fallback_win = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(1200));
                    if !WINDOW_SHOWN.swap(true, Ordering::SeqCst) {
                        let _ = fallback_win.show();
                        let _ = fallback_win.set_focus();
                    }
                });
            }
            #[cfg(target_os = "windows")]
            windows_fix::install(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            show_main_window,
            commands::get_snapshot,
            commands::login_discord,
            commands::logout_account,
            commands::refresh_network,
            commands::trust_peer,
            commands::forget_peer,
            commands::set_alias,
            commands::add_manual_address,
            commands::remove_manual_address,
            commands::allow_firewall,
            commands::search_users,
            commands::send_friend_request,
            commands::answer_friend_request,
            commands::remove_friend,
            commands::get_messages,
            commands::open_friend_chat,
            commands::open_direct_peer,
            commands::create_group,
            commands::add_members,
            commands::rename_group,
            commands::leave_group,
            commands::send_message,
            commands::edit_message,
            commands::delete_message,
            commands::toggle_reaction,
            commands::pin_message,
            commands::mark_read,
            commands::notify_typing,
            commands::get_user_profile,
            commands::attach_and_send,
            commands::send_gif,
            commands::search_gifs,
            commands::pick_and_send_files,
            commands::send_paths,
            commands::send_file_to_conversation,
            commands::send_clipboard_file,
            commands::reveal_path,
            commands::read_text_preview,
            commands::cancel_transfer,
            commands::open_path,
            commands::remove_received,
            commands::send_clipboard,
            commands::paste_received,
            commands::copy_text,
            commands::set_presence,
            commands::update_settings,
            commands::save_profile,
            commands::choose_receive_folder,
            commands::get_my_profile,
            commands::update_my_profile,
            commands::pick_and_upload_profile_media,
            commands::upload_profile_media_bytes,
            commands::delete_profile_media,
            commands::check_update,
            commands::download_update,
            commands::install_update,
            commands::open_external_url,
            commands::save_media_from_url,
        ])
        .build(tauri::generate_context!())
        .expect("construction de MagicPlus Desktop");

    app.run(move |_handle, event| {
        if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
            shutdown_engine.shutdown();
        }
    });
}
