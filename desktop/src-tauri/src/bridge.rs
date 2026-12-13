use std::collections::HashMap;
use std::sync::Mutex;

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

pub const BRIDGE_STATE_EVENT: &str = "mcstudio://bridge-state";
const OUTBOUND_QUEUE_CAP: usize = 64;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeStatePayload {
    pub channel: String,
    pub state: String,
    pub detail: Option<String>,
}

struct BridgeConnection {
    tx: mpsc::Sender<Vec<u8>>,
    task: tauri::async_runtime::JoinHandle<()>,
}

#[derive(Default)]
pub struct NativeBridgeState {
    conns: Mutex<HashMap<String, BridgeConnection>>,
}

/// Restricts the native WebSocket transport to loopback addresses (`127.0.0.1`, `localhost`, `[::1]`).
pub fn is_allowed_bridge_url(url: &str) -> bool {
    let trimmed = url.trim();
    let Some(rest) = trimmed.strip_prefix("ws://") else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() {
        return false;
    }
    if let Some(ipv6) = authority.strip_prefix("[::1]") {
        return ipv6.is_empty() || ipv6.starts_with(':');
    }
    let host = authority.split(':').next().unwrap_or("");
    matches!(host, "127.0.0.1" | "localhost")
}

fn emit_state(app: &AppHandle, channel: &str, state: &str, detail: Option<String>) {
    let _ = app.emit(
        BRIDGE_STATE_EVENT,
        BridgeStatePayload {
            channel: channel.to_string(),
            state: state.to_string(),
            detail,
        },
    );
}

#[tauri::command]
pub async fn bridge_connect(
    app: AppHandle,
    state: State<'_, NativeBridgeState>,
    channel: String,
    url: String,
    on_frame: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    if !is_allowed_bridge_url(&url) {
        return Err(format!("Bridge URL must target loopback ws:// host: {url}"));
    }

    // Tear down any previous connection on this channel.
    if let Some(prev) = state
        .conns
        .lock()
        .map_err(|_| "Native bridge state lock poisoned".to_string())?
        .remove(&channel)
    {
        prev.task.abort();
    }

    let (ws_stream, _) = tokio_tungstenite::connect_async(&url)
        .await
        .map_err(|e| format!("Failed to connect to {url}: {e}"))?;

    let (mut ws_sink, mut ws_reader) = ws_stream.split();
    let (tx, mut rx) = mpsc::channel::<Vec<u8>>(OUTBOUND_QUEUE_CAP);

    let app_for_task = app.clone();
    let chan_for_task = channel.clone();

    emit_state(&app, &channel, "open", None);

    let task = tauri::async_runtime::spawn(async move {
        let writer = async {
            while let Some(bytes) = rx.recv().await {
                if ws_sink.send(Message::Binary(bytes.into())).await.is_err() {
                    break;
                }
            }
            let _ = ws_sink.close().await;
        };

        let reader = async {
            while let Some(msg) = ws_reader.next().await {
                match msg {
                    Ok(Message::Binary(data)) => {
                        if on_frame.send(InvokeResponseBody::Raw(data.to_vec())).is_err() {
                            break;
                        }
                    }
                    Ok(Message::Close(_)) => break,
                    Ok(_) => {}
                    Err(e) => {
                        emit_state(&app_for_task, &chan_for_task, "error", Some(e.to_string()));
                        break;
                    }
                }
            }
        };

        tokio::select! {
            _ = writer => {}
            _ = reader => {}
        }

        emit_state(&app_for_task, &chan_for_task, "closed", None);
    });

    state
        .conns
        .lock()
        .map_err(|_| "Native bridge state lock poisoned".to_string())?
        .insert(channel, BridgeConnection { tx, task });

    Ok(())
}

#[tauri::command]
pub fn bridge_send_frame(
    state: State<'_, NativeBridgeState>,
    channel: String,
    bytes: Vec<u8>,
    drop_if_full: bool,
) -> Result<bool, String> {
    let guard = state
        .conns
        .lock()
        .map_err(|_| "Native bridge state lock poisoned".to_string())?;
    let Some(conn) = guard.get(&channel) else {
        return Ok(false);
    };
    if drop_if_full {
        Ok(conn.tx.try_send(bytes).is_ok())
    } else {
        let tx = conn.tx.clone();
        drop(guard);
        match tx.try_send(bytes) {
            Ok(()) => Ok(true),
            Err(mpsc::error::TrySendError::Full(b)) => {
                tauri::async_runtime::spawn(async move {
                    let _ = tx.send(b).await;
                });
                Ok(true)
            }
            Err(mpsc::error::TrySendError::Closed(_)) => Ok(false),
        }
    }
}

#[tauri::command]
pub fn bridge_disconnect(
    app: AppHandle,
    state: State<'_, NativeBridgeState>,
    channel: String,
) -> Result<(), String> {
    if let Some(prev) = state
        .conns
        .lock()
        .map_err(|_| "Native bridge state lock poisoned".to_string())?
        .remove(&channel)
    {
        prev.task.abort();
        emit_state(&app, &channel, "closed", None);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bridge_url_guard_allows_only_loopback_ws() {
        assert!(is_allowed_bridge_url("ws://127.0.0.1:25580"));
        assert!(is_allowed_bridge_url("ws://127.0.0.1:25580/"));
        assert!(is_allowed_bridge_url("ws://localhost:25580"));
        assert!(is_allowed_bridge_url("ws://[::1]:25580"));
        assert!(!is_allowed_bridge_url("wss://127.0.0.1:25580"));
        assert!(!is_allowed_bridge_url("ws://example.com:25580"));
        assert!(!is_allowed_bridge_url("http://127.0.0.1:25580"));
        assert!(!is_allowed_bridge_url("ws://127.0.0.1.evil.com:25580"));
    }
}
