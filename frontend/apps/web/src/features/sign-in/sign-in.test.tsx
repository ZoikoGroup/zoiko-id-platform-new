import { ApiError } from "@zoiko/api-client";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const flow = { passkeyOptions: vi.fn(), passkeyVerify: vi.fn(), passwordSignIn: vi.fn() };
vi.mock("@/lib/runtime", () => ({ useRuntime: () => ({ flow }) }));
vi.mock("@/lib/webauthn", async (orig) => ({
  ...(await orig<typeof import("@/lib/webauthn")>()),
  browserSupportsWebAuthn: () => true,
  getPasskey: vi.fn(),
}));

import { SignIn } from "@/features/sign-in/sign-in";

function unknownClient(): ApiError {
  return new ApiError({ status: 400, code: "CLIENT_UNKNOWN", message: "Unknown client." } as never);
}

describe("sign-in with a saved workspace this server does not know", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("forgets the saved workspace and asks for it again instead of failing the same way every time", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    flow.passkeyOptions.mockRejectedValueOnce(unknownClient());

    render(<SignIn connections={[]} workspace="Acme" returnTo="/overview" />);
    fireEvent.click(screen.getByRole("button", { name: /passkey/i }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith("/sign-in?error=workspace_unknown&returnTo=%2Foverview"));
    expect(fetchSpy).toHaveBeenCalledWith("/api/workspace", expect.objectContaining({ method: "DELETE" }));
  });

  it("tells a person whose company account is not linked what to do next", () => {
    render(<SignIn connections={[]} workspace="Acme" error="account_not_linked" />);
    expect(screen.getByText(/not linked to a person in this workspace/i)).toBeTruthy();
    expect(screen.getByText(/ask an administrator/i)).toBeTruthy();
  });

  it("explains the forgotten workspace when the page comes back", () => {
    render(<SignIn connections={[]} workspace={null} error="workspace_unknown" />);
    expect(screen.getByText(/remembered a workspace this server does not have/i)).toBeTruthy();
    // and the form to choose it again is already open, not hidden behind another button
    expect(screen.getByLabelText(/email address or workspace name/i)).toBeTruthy();
  });
});

describe("a passkey refused on the default workspace", () => {
  afterEach(cleanup);
  it("points to Change instead of only saying it failed", async () => {
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    flow.passkeyOptions.mockResolvedValueOnce({ challenge: "c" });
    flow.passkeyVerify.mockRejectedValueOnce(
      new ApiError({ status: 401, code: "AUTHENTICATOR_NOT_ACTIVE", message: "Authentication failed." } as never),
    );
    render(<SignIn connections={[]} workspace={null} />);
    fireEvent.click(screen.getByRole("button", { name: /passkey/i }));
    await waitFor(() => expect(screen.getByText(/not registered in the default workspace/i)).toBeTruthy());
  });
});

describe("any failed sign-in offers the workspace form", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    flow.passkeyOptions.mockReset();
    flow.passkeyVerify.mockReset();
    flow.passwordSignIn.mockReset();
  });

  it("opens it, with its help text, when a passkey attempt fails in a saved workspace", async () => {
    flow.passkeyOptions.mockRejectedValueOnce(new Error("NotAllowedError"));
    render(<SignIn connections={[]} workspace="acme" />);
    // the saved workspace is shown closed: no form yet
    expect(screen.queryByLabelText(/email address or workspace name/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /passkey/i }));
    await waitFor(() => expect(screen.getByText(/couldn't sign you in/i)).toBeTruthy());
    expect(screen.getByLabelText(/email address or workspace name/i)).toBeTruthy();
    expect(screen.getByText(/not signing in\? enter your email address or your company's workspace name/i)).toBeTruthy();
  });

  it("opens it when the default workspace has no such passkey, and when a password is refused", async () => {
    flow.passwordSignIn.mockRejectedValueOnce(new ApiError({ status: 401, code: "UNAUTHENTICATED", message: "no" } as never));
    render(<SignIn connections={[]} workspace={null} />);
    fireEvent.change(screen.getByLabelText(/work email address/i), { target: { value: "a@acme.com" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "wrong-password" } });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    await waitFor(() => expect(screen.getByText(/did not match/i)).toBeTruthy());
    expect(screen.getByText(/not signing in\? enter your email address/i)).toBeTruthy();
  });

  it("does not push the workspace form on someone who is only rate limited", async () => {
    flow.passwordSignIn.mockRejectedValueOnce(new ApiError({ status: 429, code: "RATE_LIMITED", message: "slow down" } as never));
    render(<SignIn connections={[]} workspace="acme" />);
    fireEvent.change(screen.getByLabelText(/work email address/i), { target: { value: "a@acme.com" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "whatever-123" } });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    await waitFor(() => expect(screen.getByText(/too many attempts/i)).toBeTruthy());
    expect(screen.queryByLabelText(/email address or workspace name/i)).toBeNull();
  });
});

describe("a new browser with no workspace this server knows", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    flow.passwordSignIn.mockReset();
  });

  it("signs in on the workspace it found with the email and password already typed, without asking again", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/workspace")) return new Response(JSON.stringify({ workspace: "acme", display_name: "Acme", console_client_id: "client-acme" }), { status: 200 });
      return new Response("{}", { status: 200 });
    });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    flow.passwordSignIn.mockRejectedValueOnce(unknownClient());
    render(<SignIn connections={[]} workspace={null} returnTo="/overview" />);
    fireEvent.change(screen.getByLabelText(/work email address/i), { target: { value: "a@acme.com" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "a-long-password-1" } });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/overview"));
    const login = fetchSpy.mock.calls.find(([u]) => String(u).includes("/authn/password/login"));
    expect(login).toBeTruthy();
    expect(JSON.parse(String((login?.[1] as RequestInit).body))).toEqual({ client_id: "client-acme", email: "a@acme.com", password: "a-long-password-1" });
    expect(assign).not.toHaveBeenCalledWith(expect.stringContaining("workspace_found")); // the person is not sent back to type it again
  });

  it("finds the workspace from the typed email and reloads on it, instead of only failing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    flow.passwordSignIn.mockRejectedValueOnce(unknownClient());
    render(<SignIn connections={[]} workspace={null} returnTo="/overview" />);
    fireEvent.change(screen.getByLabelText(/work email address/i), { target: { value: "a@acme.com" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "a-long-password-1" } });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/sign-in?reason=workspace_found&returnTo=%2Foverview"));
    expect(fetchSpy).toHaveBeenCalledWith("/api/workspace", expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "a@acme.com" }) }));
  });

  it("falls back to asking for the workspace when that address has no account here", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) =>
      init?.method === "POST" ? new Response("{}", { status: 404 }) : new Response("{}", { status: 200 }),
    );
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    flow.passwordSignIn.mockRejectedValueOnce(unknownClient());
    render(<SignIn connections={[]} workspace={null} returnTo="/overview" />);
    fireEvent.change(screen.getByLabelText(/work email address/i), { target: { value: "x@acme.com" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "a-long-password-1" } });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/sign-in?error=workspace_unknown&returnTo=%2Foverview"));
  });

  it("tells the person their workspace was found", () => {
    render(<SignIn connections={[]} workspace="acme" reason="workspace_found" />);
    expect(screen.getByText(/we found your workspace/i)).toBeTruthy();
  });
});

describe("sign-in with an email and a password", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    flow.passwordSignIn.mockReset();
  });

  it("offers the passkey first and the email form below it, with Login, Register and Reset Password tabs", () => {
    render(<SignIn connections={[{ id: "c1", label: "Company SSO" }]} workspace="Acme" />);
    expect(screen.getByRole("button", { name: /sign in with a passkey/i })).toBeTruthy();
    expect(screen.getByLabelText("Work Email address")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("link", { name: /continue with company sso/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /continue with google/i })).toBeTruthy(); // the passkey, Google and the company's own connections only
    expect(screen.queryByText(/apple|microsoft/i)).toBeNull();
    const tabs = within(screen.getByRole("navigation", { name: "Account" }));
    for (const tab of ["Login", "Register", "Reset Password"]) expect(tabs.getByRole("link", { name: tab })).toBeTruthy();
  });

  it("signs in with the address and password, then opens the app session and goes to the page asked for", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    flow.passwordSignIn.mockResolvedValueOnce({ session_id: "s" });
    render(<SignIn connections={[]} workspace="Acme" returnTo="/overview" />);
    fireEvent.change(screen.getByLabelText("Work Email address"), { target: { value: " name@company.com " } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Log In" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/overview"));
    expect(flow.passwordSignIn).toHaveBeenCalledWith("name@company.com", "correct horse battery");
    expect(fetchSpy).toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({ method: "POST" }));
  });

  it("says one thing for every refusal, and never which part was wrong", async () => {
    flow.passwordSignIn.mockRejectedValueOnce(new ApiError({ status: 401, code: "AUTHENTICATION_FAILED", message: "Authentication failed." } as never));
    render(<SignIn connections={[]} workspace="Acme" />);
    fireEvent.change(screen.getByLabelText("Work Email address"), { target: { value: "name@company.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "not the password" } });
    fireEvent.click(screen.getByRole("button", { name: "Log In" }));
    await waitFor(() => expect(screen.getByText(/did not match, or this account has no password yet/i)).toBeTruthy());
  });

  it("always offers Company SSO: it asks which company when none is chosen, and says so plainly when the company has none set up", () => {
    const { unmount } = render(<SignIn connections={[]} workspace={null} />);
    expect(screen.queryByLabelText(/email address or workspace name/i)).toBeNull(); // the page stays one screen until asked
    fireEvent.click(screen.getByRole("button", { name: /continue with company sso/i }));
    expect(screen.getByLabelText(/email address or workspace name/i)).toBeTruthy();
    unmount();
    render(<SignIn connections={[]} workspace="Acme" />);
    fireEvent.click(screen.getByRole("button", { name: /continue with company sso/i }));
    expect(screen.getByText(/single sign-on is not set up for Acme yet/i)).toBeTruthy();
  });

  it("keeps Log in off until both fields are filled in", () => {
    render(<SignIn connections={[]} workspace="Acme" />);
    expect((screen.getByRole("button", { name: "Log In" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Work Email address"), { target: { value: "name@company.com" } });
    expect((screen.getByRole("button", { name: "Log In" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
