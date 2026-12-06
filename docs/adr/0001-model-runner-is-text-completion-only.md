# Model Runner is text completion only

Status: accepted

The Model Runner interface takes a system prompt, a prompt and settings, and returns text and usage. It has no tool-calling or message-history concept. `claude` headless, Bedrock and opencode expose tools in incompatible ways, and a richer interface would force every provider to emulate the others or leave third parties unable to add one. The cost: an agent Subject that needs tools runs its own loop (the case study uses a textual tool protocol) or calls its provider's SDK directly and reports a Trajectory. Model Runner and Subject stay separate interfaces for this reason. Tool calls are assessed from the Trajectory the Subject returns, so this limits who runs a tool loop, not what can be evaluated. A tool-calling interface can later be added as an optional extension without breaking existing Model Runners.
