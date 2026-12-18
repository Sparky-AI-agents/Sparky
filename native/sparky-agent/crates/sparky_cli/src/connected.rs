// Bound to one host-selected connection. No OAuth credential crosses this pipe.
use async_trait::async_trait;
use serde_json::{json, Value};
use sparky_ai::{
    AssistantMessageEvent as E, CompletionOptions, EventStream, LlmProvider, Message, ToolCall,
};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};
use tokio::sync::oneshot;

type Reply = Result<Value, ()>;
static PENDING: OnceLock<Mutex<HashMap<u64, oneshot::Sender<Reply>>>> = OnceLock::new();
static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
pub struct Connected;
pub fn reply(value: &Value) {
    if let Some(id) = value["requestId"].as_u64() {
        if let Some(tx) = PENDING
            .get_or_init(Default::default)
            .lock()
            .unwrap()
            .remove(&id)
        {
            let _ = tx.send(if value["ok"] == true {
                Ok(value["answer"].clone())
            } else {
                Err(())
            });
        }
    }
}
#[async_trait]
impl LlmProvider for Connected {
    fn provider_name(&self) -> &str {
        "connected"
    }
    async fn complete(
        &self,
        messages: &[Message],
        options: &CompletionOptions,
    ) -> anyhow::Result<Message> {
        let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        PENDING
            .get_or_init(Default::default)
            .lock()
            .unwrap()
            .insert(id, tx);
        super::write_json_line(
            json!({"type":"inference.request","requestId":id,"messages":messages,"tools":options.tools}),
        );
        let result = tokio::time::timeout(std::time::Duration::from_secs(190), rx).await;
        PENDING.get().unwrap().lock().unwrap().remove(&id);
        let v = result?
            .map_err(|_| anyhow::anyhow!("Connection closed"))?
            .map_err(|_| anyhow::anyhow!("Connected provider unavailable"))?;
        let content = v["text"]
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("Invalid connected model response"))?;
        let mut calls = vec![];
        for (n, item) in v["calls"]
            .as_array()
            .ok_or_else(|| anyhow::anyhow!("Invalid tool list"))?
            .iter()
            .enumerate()
        {
            anyhow::ensure!(n < 16, "Too many calls");
            let name = item["name"].as_str().unwrap_or("");
            anyhow::ensure!(
                options.tools.iter().any(|t| t.name == name),
                "Unknown model tool"
            );
            let args: Value = serde_json::from_str(item["arguments"].as_str().unwrap_or(""))?;
            anyhow::ensure!(args.is_object(), "Invalid tool parameters");
            calls.push(ToolCall {
                id: format!("sparky-{id}-{n}"),
                name: name.into(),
                arguments: args,
            });
        }
        Ok(Message::assistant(
            content,
            if calls.is_empty() { None } else { Some(calls) },
        ))
    }
    async fn stream(
        &self,
        messages: &[Message],
        options: &CompletionOptions,
    ) -> anyhow::Result<EventStream> {
        let message = self.complete(messages, options).await?;
        let mut events = vec![E::TextDelta(message.text())];
        for call in message.tool_calls.unwrap_or_default() {
            events.push(E::ToolCallDelta {
                id: call.id,
                name: call.name,
                arguments_delta: call.arguments.to_string(),
            })
        }
        events.push(E::Done { usage: None });
        Ok(Box::pin(futures::stream::iter(events)))
    }
}
