# model-list

The organisation lists the models caseworkers may use. Each says its own address and how it is called, so Settings
shows only a choice of model by name and a box for the caseworker's own key.

**What it does**
- `gateway.models` lists two models on one gateway: Claude behind the gateway's Bedrock InvokeModel API
  (`api: "bedrock-invoke"`, at `https://ai.example.gov.uk/bedrock`), and a chat completions model at `/v1`.
- Each model is called its own way for everything: the ✦ requests and the assistant. For `bedrock-invoke`, requests go
  to `…/bedrock/model/{model}/invoke` and `…/invoke-with-response-stream` in the Anthropic Messages format, with the
  key as a bearer token, so the assistant has tool calling.
- `allowed.gateway.baseUrl` keeps every request on `ai.example.gov.uk`. The library and model files are fixed, as in
  `fixed-endpoints`.

**What it leaves open**
- Which of the two models to use. One key serves both, as they are on the same gateway.
- Each caseworker still enters their own key and agrees to what is sent.
