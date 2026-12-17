// HeartCode headless and in full screen against the scripted fake AI server (test/fake.mjs), part 1 of 3: the
// tests are in models-cases.mjs (the three parts run at the same time, each in its own sandbox with its own fake).
// No real model: a test scripts what the "model" answers (text, thinking, tool calls, errors), runs HeartCode for
// real, and checks what is on disk, in the events, and in what HeartCode SENT (the fake records every request:
// prompts, tools, system prompt parts). See the header of models-cases.mjs, and test/run.mjs for how it runs.
globalThis.PART = 0
await import('./models-cases.mjs')
