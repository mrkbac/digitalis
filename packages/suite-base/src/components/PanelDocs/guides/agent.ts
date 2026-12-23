// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro:
    "Ask questions about your data. The agent reads it, answers and can set up panels for you.",
  tasks: [
    {
      title: "Ask a question",
      steps: [
        "Open **Agent** in the right sidebar.",
        "Click **Log in with OpenRouter**. Free models need no credits.",
        "Ask, e.g. “When was the robot moving fastest?”",
      ],
    },
    {
      title: "Let it build a layout",
      steps: [
        "Open **Agent** in the right sidebar.",
        "Say what you want to see, e.g. “Plot speed next to the front camera”.",
        "Click **Undo these changes** if you don't like the result.",
      ],
    },
    {
      title: "Find a recording",
      steps: [
        "Choose **Open…** in the app menu.",
        "Click **Ask the agent**.",
        "Describe it, e.g. “A recording with camera and lidar”.",
      ],
    },
    {
      title: "Use your own model",
      intro: "Works with OpenAI, Ollama, LM Studio and other OpenAI-compatible servers.",
      steps: [
        "Open **Agent** in the right sidebar.",
        "Click **Add a server (OpenAI, Ollama, LM Studio…)**.",
        "Type the **Base URL** and pick a model that supports tool calls.",
        "Click **Save**.",
      ],
    },
  ],
  sections: [
    {
      title: "Privacy",
      items: [
        ["OpenRouter", "What the agent reads is sent to OpenRouter and the model's provider."],
        ["Free models", "Their providers may keep what you send."],
        ["No data retention", "This model filter leaves only providers that keep nothing."],
        ["Your own server", "Gets requests directly from your browser."],
      ],
    },
    {
      title: "Permissions",
      items: [
        ["Asks first", "Before it runs a script, takes a screenshot or records a clip."],
        ["Stop asking", "Choose **Always allow** when it asks. **Settings…** can undo that."],
      ],
    },
    {
      title: "More",
      items: [
        ["Custom instructions", "Sent with every question, e.g. “Use metric units”."],
        ["Saved questions", "Are offered in every new chat."],
        ["Images", "Attach, paste or drop them into the question."],
        ["Earlier chats", "Are kept in this browser."],
      ],
    },
  ],
};

export default docs;
