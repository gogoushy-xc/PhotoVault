#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();

    if args.iter().any(|a| a == "--install-shell") {
        let include_folder = args.iter().any(|a| a == "--with-folder-menu");
        match liubai_lib::shell::install(include_folder) {
            Ok(_) => std::process::exit(0),
            Err(e) => {
                eprintln!("[shell] install failed: {}", e);
                std::process::exit(1);
            }
        }
    }

    if args.iter().any(|a| a == "--install-folder-menu-only") {
        match liubai_lib::shell::install_folder_menu_only() {
            Ok(_) => std::process::exit(0),
            Err(e) => {
                eprintln!("[shell] folder menu install failed: {}", e);
                std::process::exit(1);
            }
        }
    }

    if args.iter().any(|a| a == "--remove-shell") {
        match liubai_lib::shell::remove() {
            Ok(_) => std::process::exit(0),
            Err(e) => {
                eprintln!("[shell] remove failed: {}", e);
                std::process::exit(1);
            }
        }
    }

    if args.iter().any(|a| a == "--open-default-apps") {
        let _ = liubai_lib::shell::open_default_apps();
        std::process::exit(0);
    }

    liubai_lib::portable::configure_portable_env();

    std::panic::set_hook(Box::new(|info| {
        let loc = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(|s| s.as_str()))
            .unwrap_or("non-string panic payload");
        liubai_lib::mpv_engine::runtime_log(&format!("PANIC at {loc}: {payload}"));
    }));

    liubai_lib::run();
}
