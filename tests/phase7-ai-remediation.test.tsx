import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { mockRecordExpense, mockConvertMessage } = vi.hoisted(() => ({
  mockRecordExpense: vi.fn(),
  mockConvertMessage: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/features/expenses/actions", () => ({
  recordExpenseAction: mockRecordExpense,
}));

vi.mock("@/features/chat/actions", () => ({
  convertMessageToAction: mockConvertMessage,
}));

import { suggestActionFromMessage } from "@/features/chat/action-suggestions";
import { ActionConvertDialog } from "@/features/chat/components/action-convert-dialog";
import { parseActionProposal } from "@/lib/ai/proposals";
import { geminiAdapter } from "@/lib/ai/providers/gemini";
import { nemotronAdapter } from "@/lib/ai/providers/nemotron";

function sseStreamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

async function readAll(stream: ReadableStream<string>): Promise<string> {
  const reader = stream.getReader();
  let out = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    out += value;
  }
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("NVIDIA Nemotron adapter remediation", () => {
  const baseParams = {
    apiKey: "nvapi-test-key-12345",
    model: "nvidia/nemotron-3.5-lightning-30b-a3b",
    systemPrompt: "You are Outsee AI.",
    messages: [{ role: "user" as const, content: "Hi!" }],
    maxOutputTokens: 256,
    signal: new AbortController().signal,
  };

  it("disables extended thinking on testConnection and rejects reasoning-only empty responses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "OK", reasoning_content: null } }],
          usage: { prompt_tokens: 10, completion_tokens: 2 },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "", reasoning_content: "thinking..." } }],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const okRes = await nemotronAdapter.testConnection({
      apiKey: baseParams.apiKey,
      model: baseParams.model,
      signal: baseParams.signal,
    });
    expect(okRes.ok).toBe(true);
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as {
      chat_template_kwargs?: { enable_thinking?: boolean };
    };
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });

    const emptyRes = await nemotronAdapter.testConnection({
      apiKey: baseParams.apiKey,
      model: baseParams.model,
      signal: baseParams.signal,
    });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.errorCode).toBe("empty_response");
  });

  it("maps invalid API key (401) to invalid_key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ error: { message: "Unauthorized" } }),
      }),
    );
    await expect(nemotronAdapter.streamChat(baseParams)).rejects.toMatchObject({
      code: "invalid_key",
      provider: "nemotron",
    });
  });

  it("filters out reasoning_content and emits only actual answer content across split/multi SSE chunks", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: sseStreamFromChunks([
        'data: {"choices":[{"delta":{"reasoning_content":"secret thoughts"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":""}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\ndata: {"choices":[{"delta":{"content":"lo "}}]}\n',
        'data: {"choices":[{"delta":{"con',
        'tent":"hiker!"}}]}\n\n',
        "data: {malformed-json}\n\n",
        'data: {"usage":{"prompt_tokens":12,"completion_tokens":5}}\n',
        "data: [DONE]",
      ]),
    });
    vi.stubGlobal("fetch", fetchMock);

    const reqBody = await nemotronAdapter.streamChat(baseParams);
    const sent = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as {
      chat_template_kwargs?: { enable_thinking?: boolean };
    };
    expect(sent.chat_template_kwargs).toEqual({ enable_thinking: false });

    const text = await readAll(reqBody.stream);
    expect(text).toBe("Hello hiker!");
    expect(text).not.toContain("secret thoughts");
    expect(await reqBody.usagePromise).toEqual({ inputTokens: 12, outputTokens: 5 });
  });

  it("rejects reasoning-only streaming responses with empty_response error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        body: sseStreamFromChunks([
          'data: {"choices":[{"delta":{"reasoning_content":"still thinking..."}}]}\n\n',
          "data: [DONE]\n\n",
        ]),
      }),
    );

    const res = await nemotronAdapter.streamChat(baseParams);
    await expect(readAll(res.stream)).rejects.toMatchObject({
      code: "empty_response",
    });
  });

  it("surfaces SSE provider error events and handles abort/timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        body: sseStreamFromChunks(['data: {"error":{"message":"Model overloaded"}}\n\n']),
      }),
    );
    const res = await nemotronAdapter.streamChat(baseParams);
    await expect(readAll(res.stream)).rejects.toThrow("Model overloaded");

    const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abortErr));
    await expect(nemotronAdapter.streamChat(baseParams)).rejects.toMatchObject({
      code: "timeout",
    });
  });
});

describe("Google Gemini adapter SSE hardening", () => {
  const baseParams = {
    apiKey: "AIza-test-key-12345",
    model: "gemini-3.5-flash-lite",
    systemPrompt: "You are Outsee AI.",
    messages: [{ role: "user" as const, content: "Plan a trek" }],
    maxOutputTokens: 256,
    signal: new AbortController().signal,
  };

  it("flushes trailing SSE events without newline and collects usage metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        body: sseStreamFromChunks([
          'data: {"candidates":[{"content":{"parts":[{"text":"Pack "}]}}]}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"water!"}]}}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":3}}',
        ]),
      }),
    );
    const res = await geminiAdapter.streamChat(baseParams);
    expect(await readAll(res.stream)).toBe("Pack water!");
    expect(await res.usagePromise).toEqual({ inputTokens: 8, outputTokens: 3 });
  });

  it("rejects empty Gemini stream and maps HTTP 400 API_KEY_INVALID to invalid_key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        body: sseStreamFromChunks(["data: [DONE]\n\n"]),
      }),
    );
    const res = await geminiAdapter.streamChat(baseParams);
    await expect(readAll(res.stream)).rejects.toMatchObject({ code: "empty_response" });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: async () =>
          JSON.stringify({
            error: { details: [{ reason: "API_KEY_INVALID" }], message: "API key not valid." },
          }),
      }),
    );
    await expect(geminiAdapter.streamChat(baseParams)).rejects.toMatchObject({
      code: "invalid_key",
      provider: "gemini",
    });
  });
});

describe("Expense detection, proposal parsing & editable confirmation draft", () => {
  it("extracts amount (including commas), description, category, payer hint, and flags missing fields", () => {
    const food = suggestActionFromMessage("I bought food for ₹500.");
    expect(food?.actionType).toBe("expense_draft");
    expect(food?.expenseDraft).toMatchObject({
      amount: "500",
      category: "food",
      payerHint: "sender",
      missingFields: [],
    });

    const gear = suggestActionFromMessage("I paid ₹1,200 for the camping equipment.");
    expect(gear?.expenseDraft?.amount).toBe("1200");
    expect(gear?.expenseDraft?.category).toBe("gear");
    expect(gear?.expenseDraft?.payerHint).toBe("sender");

    const fuel = suggestActionFromMessage("I spent ₹350 on fuel.");
    expect(fuel?.expenseDraft?.amount).toBe("350");
    expect(fuel?.expenseDraft?.category).toBe("transport");

    const named = suggestActionFromMessage("Ali paid ₹800 for everyone's lunch.");
    expect(named?.expenseDraft?.amount).toBe("800");
    expect(named?.expenseDraft?.payerHint).toBe("Ali");
    expect(named?.expenseDraft?.category).toBe("food");

    const ambiguous = suggestActionFromMessage("We spent ₹2,000 on transport.");
    expect(ambiguous?.expenseDraft?.amount).toBe("2000");
    expect(ambiguous?.expenseDraft?.category).toBe("transport");
    expect(ambiguous?.expenseDraft?.payerHint).toBeNull();
    expect(ambiguous?.expenseDraft?.missingFields).toEqual(["payer"]);

    const noAmount = suggestActionFromMessage("I bought snacks.");
    expect(noAmount?.expenseDraft?.amount).toBeNull();
    expect(noAmount?.expenseDraft?.missingFields).toEqual(["amount"]);
  });

  it("preserves rich expense_draft fields in parseActionProposal and flags missing payer/amount", () => {
    const parsed = parseActionProposal(
      'Sure!\n```outsee-action\n{"action_type":"expense_draft","title":"Camping food","amount":500,"category":"food"}\n```',
    );
    expect(parsed.cleanText).toBe("Sure!");
    expect(parsed.proposal).toMatchObject({
      action_type: "expense_draft",
      title: "Camping food",
      amount: 500,
      currency: "INR",
      missing_fields: ["payer"],
    });

    // Rejects invalid negative amount
    const invalid = parseActionProposal(
      '```outsee-action\n{"action_type":"expense_draft","title":"Bad","amount":-50}\n```',
    );
    expect(invalid.proposal).toBeNull();
  });

  it("creates expense ONLY on explicit confirmation with deterministic idempotency key and links message", async () => {
    mockRecordExpense.mockResolvedValueOnce({ ok: true, data: { expenseId: "exp-999" } });
    mockConvertMessage.mockResolvedValueOnce({
      ok: true,
      data: { redirectTab: "expenses", message: "Linked" },
    });

    const onOpenChange = vi.fn();
    render(
      <ActionConvertDialog
        open
        onOpenChange={onOpenChange}
        messageId="msg-123"
        messageBody="Ali paid ₹800 for everyone's lunch."
        conversationId="conv-1"
        outingId="11111111-1111-4111-8111-111111111111"
        currentUserId="u-me"
        members={[
          { userId: "u-me", displayName: "Aarav", avatarUrl: null },
          { userId: "u-ali", displayName: "Ali Khan", avatarUrl: null },
        ]}
      />,
    );

    expect((screen.getByLabelText(/Amount/i) as HTMLInputElement).value).toBe("800");
    expect((screen.getByLabelText(/Paid by/i) as HTMLSelectElement).value).toBe("u-ali");
    expect((screen.getByLabelText(/Category/i) as HTMLSelectElement).value).toBe("food");

    fireEvent.click(screen.getByRole("button", { name: "Add expense" }));

    await waitFor(() => {
      expect(mockRecordExpense).toHaveBeenCalledTimes(1);
    });
    const fd = mockRecordExpense.mock.calls[0]?.[1] as FormData;
    expect(fd.get("amount")).toBe("800");
    expect(fd.get("category")).toBe("food");
    expect(fd.get("clientRequestId")).toBe("msg-expense-msg-123");
    expect(JSON.parse(String(fd.get("payersJson")))).toEqual([{ userId: "u-ali", amount: "800" }]);
    expect(mockConvertMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        messageId: "msg-123",
        actionType: "expense_draft",
        targetId: "exp-999",
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
