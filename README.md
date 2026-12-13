# Aiviction

Aiviction is a multi-model AI chat app where you can chat with one provider or bring ChatGPT, Gemini, and Claude together in a structured, five-stage conference. Its goal is to make the models' reasoning visible and turn their different perspectives into a useful recommendation.

## What it does

- **Single-model chat:** choose ChatGPT, Gemini, or Claude from the mode menu.
- **Conference mode:** see each model's independent opening response before the models discuss and refine their recommendations together.
- **Five fixed stages:**
  1. **Opening Statements** — all three models answer independently and in parallel.
  2. **Open Discussion** — each model reviews the other opening statements.
  3. **Counterarguments** — each model challenges or qualifies the discussion.
  4. **Negotiation & Refinement** — each model presents a refined recommendation.
  5. **Final Verdict** — Aiviction synthesizes the recommendation, consensus, disagreements, limitations, and next step.
- **Transparent recommendations:** the verdict identifies majority support when it is clear, combines useful features from supporting models, and carries minority concerns into risks and safeguards.
- **File attachments:** add supported images, PDFs, and text files (up to 8 MB total) to a prompt. In demo mode, files are not analyzed.
- **Local chat history:** conversations are stored in the browser's local storage on your device.
- **Interactive landing page:** a light-to-dark radial glow, hover effects, and a small torch-style pointer spotlight outside the chat composer.
- **Demo mode:** run the app without API keys to explore its interface and five-stage conference flow using clearly identified illustrative responses.

## Run locally

Requirements: Node.js 20 or newer. The app has no runtime package dependencies.

In PowerShell, open this project folder, then run:

```powershell
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser. The welcome page links to the chat workspace. Without provider credentials, the app runs in demo mode.

## Enable live AI providers

1. Copy `.env.example` to `.env` in the project folder.
2. Add the API keys for the providers you want to use:

   ```dotenv
   OPENAI_API_KEY=your_openai_key
   GEMINI_API_KEY=your_google_ai_studio_key
   ANTHROPIC_API_KEY=your_anthropic_key
   ```

3. Save `.env` and restart the server.

Keys stay on the server and are not sent to the browser. `.env` is excluded from Git. Leave a provider's key blank to make it unavailable for live calls. Optional model overrides are `OPENAI_MODEL`, `GEMINI_MODEL`, and `ANTHROPIC_MODEL`; the defaults are listed in `.env.example`.

Get API access from the providers' official setup guides: [OpenAI](https://platform.openai.com/docs/quickstart), [Gemini](https://ai.google.dev/gemini-api/docs/quickstart), and [Anthropic](https://docs.anthropic.com/en/api/getting-started).

## How data is handled

- The server orchestrates model calls; each conference stage passes only its needed context to the next stage.
- Chat history is saved in browser local storage. The app does not save conversations to a server database.
- When live providers are configured, prompts and attached files are sent to the selected provider or conference participants for processing. Provider usage may incur charges.
- Demo responses are illustrative and are not real model outputs or votes.

## Project structure

```text
server.js          Node.js server and AI provider orchestration
public/            Landing page, chat UI, styles, and browser scripts
.env.example       Provider key and model configuration template
package.json       Start scripts and Node.js requirement
```
