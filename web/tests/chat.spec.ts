import { test, expect, type Page, type Locator } from "@playwright/test";

async function holdAction(page: Page, button: Locator) {
  await button.hover();
  await page.mouse.down();
  await expect(button).toHaveAttribute("data-pressing", "");
  await page.waitForTimeout(470);
  await page.mouse.up();
}
const settings = (page: Page) =>
  page.getByRole("button", { name: "Settings", exact: true }).click();
const closeSettings = (page: Page) =>
  page.getByRole("button", { name: "Close settings" }).click();
const find = (page: Page) =>
  page.getByRole("button", { name: "Search", exact: true }).click();
const password = () => "aR!7" + crypto.randomUUID();
const keys = new WeakMap<Page, string>();
async function start(page: Page, handle: string, pass = password()) {
  await page.getByLabel("Password", { exact: true }).fill(pass);
  await page.getByLabel("Your handle").fill(handle);
  const rect = await page.getByLabel("Drawing pad").boundingBox();
  if (!rect) throw Error("Drawing area is missing");
  await page.mouse.move(rect.x + 45, rect.y + 45);
  await page.mouse.down();
  await page.mouse.move(rect.x + 160, rect.y + 120, { steps: 10 });
  await page.mouse.up();
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      value: undefined,
      configurable: true,
    });
  });
  const download = page.waitForEvent("download");
  await expect(page.getByText("Save private login key")).toHaveCount(0);
  await page.getByText("Create & continue").click();
  await expect(page.getByText("Account created")).toBeVisible();
  await expect(page.getByText(/recovery code|remember code/i)).toHaveCount(0);
  await page.getByText("Save private login key").click();
  const key = await (await download).path();
  await page.getByLabel("Login key file").setInputFiles(key);
  keys.set(page, key);

  await expect(page.getByText("Pair with someone")).toBeVisible();
}

test("hosted passes are scoped to one site and kept out of invitations and persistent browser settings", async ({
  page,
  baseURL,
}) => {
  const site = "https://crypchat.sample.workers.dev";
  const key = (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
  let seen = 0;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== site) return route.abort();
    if (url.pathname === "/v1/access") {
      seen++;
      const valid =
        request.method() === "POST" &&
        request.headers()["x-crypchat-device"] === key;
      return route.fulfill({ status: valid ? 204 : 403 });
    }
    if (request.headers()["x-crypchat-device"] || request.method() !== "GET")
      return route.abort();
    return route.fulfill({
      response: await page.request.get(baseURL + url.pathname),
    });
  });
  await page.goto(site);
  await start(page, "relay_tester");
  await settings(page);
  await page.getByRole("button", { name: "Private relay" }).click();
  const input = page.getByLabel("Relay pass", { exact: true });
  const submit = page.getByRole("button", { name: "Check access" });
  await input.fill(site + ".example.org " + key);
  await submit.click();
  await expect(page.getByText(/Check the pass and site/)).toBeVisible();
  expect(seen).toBe(0);
  await input.fill(site + " " + key);
  await submit.click();
  await expect(
    page.getByText("Access granted until you lock this tab."),
  ).toBeVisible();
  expect(seen).toBe(1);
  await expect(input).toHaveValue("");
  await closeSettings(page);
  await page.getByText("Pair over the private relay").click();
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await page.getByRole("button", { name: "Copy Wi-Fi invitation" }).click();
  const invite = await page.getByLabel("Copy Wi-Fi invitation").inputValue();
  expect(invite.endsWith("|" + site + "|webpki1")).toBe(true);
  expect(invite.includes(key)).toBe(false);
  expect(
    await page.evaluate(
      (k) => JSON.stringify([localStorage, sessionStorage]).includes(k),
      key,
    ),
  ).toBe(false);
});

test("two clients exchange encrypted messages and display untrusted text literally", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.screenshot({ path: "test-results/desktop.png", fullPage: true });
  await start(page, "cove_1");
  await expect(page.locator(".hero")).toHaveCount(0);
  await expect(page.locator("aside")).toBeVisible();
  const left = await page.locator("aside").boundingBox();
  const right = await page.locator("section").boundingBox();
  expect(left!.x).toBe(0);
  expect(left!.width).toBeLessThanOrEqual(right!.x);
  const other = await context.newPage();
  await other.goto("/");
  await start(other, "hill_2");
  await page.locator(".person").click();
  await other.locator(".person").click();
  for (const tab of [page, other]) {
    await expect(tab.getByText("Fingerprints match")).toHaveCount(0);
    await expect(tab.getByRole("button", { name: "End chat" })).toBeHidden();
    await expect(tab.locator(".chatTop .avatar")).toHaveText(
      tab === page ? "H" : "C",
    );
    await tab.locator(".contactName").click();
    await tab.getByText("View fingerprint").click();
  }
  const first = await page.locator(".contactMenu code").allTextContents();
  expect(first.length).toBe(2);
  await expect(other.locator(".contactMenu code")).toHaveText(
    [...first].reverse(),
  );
  for (const tab of [page, other]) {
    await tab.getByText("Fingerprints match").click();
    await expect(tab.getByText("Verified this session")).toBeVisible();
    await tab.keyboard.press("Escape");
  }
  const sample = "<img src=x onerror=alert(1)> & नमस्ते";
  await other.setViewportSize({ width: 390, height: 800 });
  await other.getByRole("button", { name: "Chats", exact: true }).click();
  await page.getByLabel("Message", { exact: true }).fill(sample);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".tick")).toHaveText("Delivered");
  await other.bringToFront();
  await other.locator(".thread").first().click();
  await expect(page.locator(".tick")).toHaveText("Seen");
  await expect(other.getByRole("log")).toContainText(sample);
  await expect(other.locator("img")).toHaveCount(0);
  await other.getByLabel("Message", { exact: true }).fill("Got it");
  await other.getByLabel("Message", { exact: true }).press("Enter");
  await expect(page.getByRole("log")).toContainText("Got it");
  await page.screenshot({ path: "test-results/conversation.png" });
  const requests: string[] = [];
  await other.route("https://example.org/**", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const address = "https://example.org/review?test=1";
  const outgoing = page.getByLabel("Message", { exact: true });
  await outgoing.fill(
    address +
      " https://name@example.org/ http://example.org/ https://127.0.0.1/ https://xn--test.org/",
  );
  await outgoing.press("Enter");
  await other.bringToFront();
  const review = other.getByRole("button", { name: /^Review / });
  await expect(review).toHaveCount(1);
  await expect(review).toContainText("example.org");
  await review.click();
  const prompt = other.getByRole("dialog", { name: "Review external link" });
  await expect(prompt.locator("bdi")).toHaveText(address);
  await prompt.getByText("Cancel").click();
  await expect(prompt).toBeHidden();
  expect(requests).toEqual([]);
  await other.evaluate(() => {
    window.open = (...args) => {
      document.body.dataset.opened = JSON.stringify(args);
      return null;
    };
  });
  await review.click();
  await prompt.getByText("Open site").click();
  await expect(other.locator("body")).toHaveAttribute(
    "data-opened",
    JSON.stringify([address, "_blank", "noopener,noreferrer"]),
  );
  await settings(other);
  await other.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(other.getByText("Welcome back")).toBeVisible();
  await expect(page.getByLabel("Message", { exact: true })).toBeDisabled();
});

test("a suspended tab locks before showing history on return", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => (localStorage.sessionLock = "60"));
  await start(page, "timeout_test");
  await settings(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator("html")).toHaveClass(/concealed/);
  await page.evaluate(() => {
    const later = Date.now() + 61000;
    Date.now = () => later;
    Object.defineProperty(document, "hidden", { value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByText("Welcome back")).toBeVisible();
  await expect(page.locator("aside")).toHaveCount(0);
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
});

test("delete only the verified local profile and leave portable credentials usable", async ({
  page,
  context,
}) => {
  test.setTimeout(60000);
  const pass = password();
  const count = () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const open = indexedDB.open("crypchat");
        open.onsuccess = () => resolve(open.result);
      });
      const records = db.transaction("sealed").objectStore("sealed").count();
      return new Promise<number>((resolve) => {
        records.onsuccess = () => {
          resolve(records.result);
          db.close();
        };
      });
    });
  await page.goto("/");
  await settings(page);
  await expect(page.getByText("Delete local profile")).toHaveCount(0);
  await expect(page.getByText("Privacy and data")).toHaveAttribute(
    "href",
    "/privacy.txt",
  );
  await closeSettings(page);
  await start(page, "clear_test", pass);
  const other = await context.newPage();
  await other.goto("/");
  await start(other, "keep_test");
  expect(await count()).toBe(2);
  await settings(page);
  await page.getByRole("button", { name: "Delete local profile" }).click();
  const confirm = page.getByRole("button", {
    name: "Delete profile and chats",
  });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Confirm login key").setInputFiles(keys.get(other)!);
  await page.getByLabel("Current password").fill(pass);
  await confirm.click();
  await expect(page.getByRole("status")).toContainText("current profile");
  await page.getByLabel("Confirm login key").setInputFiles(keys.get(page)!);
  await page.getByLabel("Current password").fill(password());
  await confirm.click();
  await expect(page.getByRole("status")).toContainText("Check your password");
  expect(await count()).toBe(2);
  await page.getByLabel("Current password").fill(pass);
  await confirm.click();
  await expect(page.getByText("Welcome back")).toBeVisible();
  expect(await count()).toBe(1);
  await expect(other.locator("header")).toContainText("@keep_test");
  await page.getByLabel("Login key file").setInputFiles(keys.get(page)!);
  await page.getByLabel("Password", { exact: true }).fill(pass);
  await page.getByText("Unlock chats").click();
  await expect(page.locator("header")).toContainText("@clear_test");
  expect(await count()).toBe(2);
});

test("only 1.0 login keys are accepted and backups stay in Settings", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByText("Unlock", { exact: true }).click();
  await expect(
    page.getByText(/upgrade|recovery code|restore chats/i),
  ).toHaveCount(0);
  await page.getByLabel("Login key file").setInputFiles({
    name: "older.key",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("crypchat-login-v5." + "a".repeat(64) + ".fixture"),
  });
  await page.getByLabel("Password", { exact: true }).fill(password());
  await page.getByText("Unlock chats").click();
  await expect(page.getByRole("alert")).toContainText("1.0 login key");
});

test("idle signup discards an unconfirmed key and password", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Your handle").fill("pending_test");
  await page.getByLabel("Password", { exact: true }).fill(password());
  const box = (await page.getByLabel("Drawing pad").boundingBox())!;
  await page.mouse.move(box.x + 22, box.y + 22);
  await page.mouse.down();
  await page.mouse.move(box.x + 70, box.y + 60, { steps: 4 });
  await page.mouse.up();
  await page.getByText("Create & continue").click();
  await expect(page.getByText("Save private login key")).toBeVisible();
  await page.evaluate(() => {
    const later = Date.now() + 301000;
    Date.now = () => later;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByLabel("Your handle")).toHaveValue("");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await expect(page.getByText("Save private login key")).toHaveCount(0);
});

test("narrow layout, random handle, invalid input and undo", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await page.screenshot({ path: "test-results/mobile.png", fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await page.getByRole("button", { name: "Random" }).click();
  await expect(page.getByLabel("Your handle")).toHaveValue(/^[a-z]+[0-9]+$/);
  await page.getByText("Create & continue").click();
  await expect(page.getByRole("alert")).toContainText("Draw a line");
  await page.getByLabel("Drawing pad").click();
  await page.getByLabel("Undo last stroke").click();
  await expect(page.getByText("Draw here")).toBeVisible();
});

test("manual transfer works with blocked clipboard access and rejects duplicate packets", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  const other = await context.newPage();
  const invites: string[] = [];
  for (const tab of [page, other]) {
    await tab.goto("/");
    await start(tab, tab === page ? "wave_1" : "pine_2");
    await tab.getByText("Pair manually", { exact: false }).click();
    await tab.getByRole("button", { name: "Copy my invitation" }).click();
    invites.push(await tab.getByLabel("Copy my invitation").inputValue());
  }
  for (const tab of [page, other]) {
    await tab
      .getByLabel("Their invitation")
      .fill(invites[tab === page ? 1 : 0]);
    await tab.getByText("Check invitation").click();
  }
  await page.getByLabel("Message", { exact: true }).fill("Manual test body");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("button", { name: "Copy encrypted packet" }).click();
  const packet = await page.getByLabel("Copy encrypted packet").inputValue();
  expect(packet.startsWith("ccp1.")).toBe(true);
  expect(packet.includes("Manual test body")).toBe(false);
  await other.getByText("Receive an encrypted packet").click();
  for (let i = 0; i < 2; i++) {
    await other.getByLabel("Encrypted packet", { exact: true }).fill(packet);
    await other.getByRole("button", { name: "Decrypt packet" }).click();
    if (!i)
      await expect(other.getByRole("log")).toContainText("Manual test body");
  }
  await expect(other.getByRole("alert")).toContainText(
    "Could not authenticate",
  );
  await expect(other.locator(".bubble")).toHaveCount(1);
  await other.getByText("Prepare seen receipt").click();
  await other.getByRole("button", { name: "Copy encrypted packet" }).click();
  const receipt = await other.getByLabel("Copy encrypted packet").inputValue();
  await page.getByText("Receive an encrypted packet").click();
  await page.getByLabel("Encrypted packet", { exact: true }).fill(receipt);
  await page.getByRole("button", { name: "Decrypt packet" }).click();
  await expect(page.locator(".tick")).toHaveText("Seen");
});

test("palette and brightness persist independently", async ({ page }) => {
  await page.goto("/");
  await settings(page);
  const choose = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const root = page.locator("html");
  await expect(choose("Blue")).toHaveAttribute("aria-pressed", "true");
  await choose("Light theme").click();
  await expect(root).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await choose("Dark theme").click();
  await expect(root).toHaveCSS("background-color", "rgb(14, 31, 47)");
  await choose("Green").click();
  await expect(root).toHaveCSS("background-color", "rgb(10, 27, 25)");
  await page.reload();
  await settings(page);
  await expect(choose("Green")).toHaveAttribute("aria-pressed", "true");
  await expect(choose("Dark theme")).toHaveAttribute("aria-pressed", "true");
  await choose("Light theme").click();
  await expect(root).toHaveCSS("background-color", "rgb(252, 253, 251)");
  await choose("Blue").click();
  await expect(root).toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test("password, encrypted history, themes and press actions", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const pass = password();
  await page.goto("/");
  await settings(page);
  await page.getByRole("button", { name: "Dark theme" }).click();
  await closeSettings(page);
  await page.screenshot({ path: "test-results/dark.png" });
  await start(page, "test_finch", pass);
  const other = await context.newPage();
  await other.goto("/");
  await start(other, "other_bird");
  for (const tab of [page, other]) await tab.locator(".person").click();

  const field = page.getByLabel("Message", { exact: true });
  await expect(field).toHaveAttribute("autocomplete", "off");
  await expect(field).toHaveAttribute("spellcheck", "false");
  await field.fill("transcript fixture");
  await field.press("Enter");
  const message = other.locator(".message").first();
  await expect(message).toContainText("transcript fixture");
  await message.hover();
  await other.mouse.down();
  await expect(other.getByRole("dialog")).toBeVisible();
  await other.mouse.up();
  const menu = other.getByRole("dialog", { name: "Message actions" });
  await expect(menu.getByText("Tap to react", { exact: true })).toBeVisible();
  await expect(menu.locator(".emojis [data-confirm]")).toHaveCount(0);
  await expect(menu.locator(".choices")).toHaveCSS("backdrop-filter", /blur/);
  await other.screenshot({ path: "test-results/hold.png" });
  await other.getByRole("button", { name: "React 👍" }).click();
  await expect(other.getByRole("dialog")).toBeHidden();
  await expect(page.locator(".reactions")).toContainText("👍");
  const fill = page.locator(".waterFill");
  const water = await fill.evaluate((el) => {
    const animation = el.getAnimations()[0];
    animation.pause();
    const levels = [180, 560, 1000].map((ms) => {
      animation.currentTime = ms;
      return getComputedStyle(el).clipPath;
    });
    animation.play();
    return levels;
  });
  expect(water.every((level) => level.startsWith("polygon("))).toBe(true);
  expect(new Set(water).size).toBe(3);
  await message.click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("button", { name: "React 👍" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await menu.getByRole("button", { name: "React 👍" }).click();
  await expect(page.locator(".reactions")).toHaveCount(0);
  await message.click({ button: "right" });
  await other.getByRole("button", { name: "More reactions" }).click();
  await other.getByRole("button", { name: "React 🔥" }).click();
  await expect(page.locator(".waterFill")).toHaveText("🔥");
  await message.click({ button: "right" });
  await other.getByRole("button", { name: "Reply" }).click();
  await expect(other.getByRole("dialog")).toBeVisible();
  await holdAction(other, other.getByRole("button", { name: "Reply" }));
  const reply = other.getByLabel("Message", { exact: true });
  await reply.fill("reply fixture");
  await reply.press("Enter");
  await expect(page.locator("blockquote")).toContainText("transcript fixture");
  await page.getByRole("button", { name: "Go to original message" }).click();
  await expect(page.locator(".message").first()).toBeFocused();
  await page.locator(".message").first().press("Enter");
  await holdAction(
    page,
    page.getByRole("button", { name: "Edit", exact: true }),
  );
  await field.fill("updated fixture");
  await field.press("Enter");
  await expect(message).toContainText("updated fixture");
  await page.locator(".message").last().press("Enter");
  await page.getByRole("button", { name: "Forward", exact: true }).click();
  await page.getByText("To @other_bird").click();
  await field.press("Enter");
  await expect(other.getByText("Forwarded")).toBeVisible();
  await page.locator(".message").last().press("Enter");
  await page.getByText("Unsend", { exact: true }).click();
  await holdAction(page, page.getByText("Confirm unsend"));
  await expect(other.getByText("Forwarded")).toHaveCount(0);
  await page.locator(".message").last().press("Enter");
  await page.getByText("Delete", { exact: true }).click();
  await holdAction(page, page.getByText("Delete for me"));
  await expect(page.locator(".message")).toHaveCount(1);
  await expect(other.locator(".message")).toHaveCount(2);
  const safe = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open("crypchat");
      req.onsuccess = () => resolve(req.result);
    });
    const all = await new Promise<unknown[]>((resolve) => {
      const req = db.transaction("sealed").objectStore("sealed").getAll();
      req.onsuccess = () => resolve(req.result);
    });
    return (
      all.length === 2 &&
      all.every(
        (row) =>
          !!row &&
          typeof row === "object" &&
          Object.keys(row).sort().join(",") === "blob,version" &&
          typeof (row as { blob: unknown }).blob === "string",
      ) &&
      !/fixture|crypchat-login-|crypchat-chats-|test_finch|other_bird/.test(
        JSON.stringify([...all, localStorage, sessionStorage]),
      )
    );
  });
  expect(safe).toBe(true);
  await settings(page);
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await page.getByLabel("Login key file").setInputFiles(keys.get(page)!);
  await page.getByLabel("Password", { exact: true }).fill(password());
  await page.getByRole("button", { name: "Unlock chats" }).click();
  await expect(page.getByRole("alert")).toContainText("Check your password");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await page.getByLabel("Password", { exact: true }).fill(pass);
  await page.getByRole("button", { name: "Unlock chats" }).click();
  await expect(page.locator("aside")).toBeVisible();
  await page.locator("aside .thread").last().click();
  await expect(page.getByRole("log")).toContainText("updated fixture");
  await expect(page.getByRole("log")).not.toContainText("reply fixture");
  await settings(page);
  await expect(
    page.getByRole("button", { name: "Dark theme" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("directory controls, local search, pin, block, unblock and local clear", async ({
  page,
  context,
}) => {
  test.setTimeout(55000);
  const pass = password();
  await page.goto("/");
  await settings(page);
  await page.getByRole("button", { name: "Dark theme" }).click();
  await closeSettings(page);
  await start(page, "pine", pass);
  const sidebar = await page.locator("aside").boundingBox();
  const header = await page.locator("header").boundingBox();
  expect(header!.x + header!.width).toBeLessThanOrEqual(
    sidebar!.x + sidebar!.width,
  );
  const other = await context.newPage();
  await other.goto("/");
  await start(other, "maple");
  const search = page.getByLabel("Search chats and messages");
  await expect(page.locator("header")).toContainText("@pine");
  await expect(page.getByText("How it works")).toHaveCount(0);
  await expect(search).toBeHidden();
  const height = await page
    .locator(".searchRow")
    .evaluate((el) => el.getBoundingClientRect().height);
  await find(page);
  await expect(search).toBeFocused();
  await search.fill("maple");
  await expect
    .poll(async () => (await page.locator(".searchRow").boundingBox())!.height)
    .toBeGreaterThan(height);
  await page.locator("aside .thread").filter({ hasText: "maple" }).click();
  await other.locator(".person").click();

  const send = async (body: string) => {
    const field = other.getByLabel("Message", { exact: true });
    await field.fill(body);
    await field.press("Enter");
    await expect(other.locator(".bubble").last()).toHaveText(body);
  };
  await send("meet at the lake");
  await expect(page.locator(".bubble")).toHaveText("meet at the lake");
  await page.bringToFront();
  await find(page);
  await search.fill("lake");
  await expect(page.locator(".hit")).toHaveCount(1);
  await page.screenshot({
    path: "test-results/search.png",
    animations: "disabled",
  });
  await page.locator(".hit").click();
  const menu = page.locator(".contactName");
  const pick = async (label: string) =>
    page
      .getByRole("dialog", { name: "Contact options" })
      .getByRole("button", { name: label, exact: true })
      .click();
  await page.locator(".contactName").click();
  await expect(page.locator(".contactMenu")).toBeVisible();
  await page.screenshot({
    path: "test-results/contact.png",
    animations: "disabled",
  });
  await pick("Pin chat");
  await expect(page.getByLabel("Pinned")).toBeVisible();
  await menu.click();
  await pick("Add to group");
  await page.getByLabel("Group name").fill("Friends");
  await pick("Save group");
  await page.getByRole("button", { name: "Groups", exact: true }).click();
  await expect(page.getByText("Friends", { exact: true })).toBeVisible();
  await expect(page.locator("aside .thread")).toContainText("maple");
  await menu.click();
  await pick("Block");
  await expect(page.locator(".composer")).toBeHidden();
  await send("suppressed");
  await expect(other.locator(".tick").last()).toHaveAttribute(
    "aria-label",
    "Awaiting delivery",
  );
  await expect(page.locator("aside .thread")).toHaveCount(0);
  await settings(page);
  await page.getByRole("button", { name: "Blocked contacts" }).click();
  await expect(page.getByRole("dialog")).toContainText("maple");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Unblock" })
    .click();
  await closeSettings(page);
  await expect(page.locator(".composer")).toBeVisible();
  await send("after unblock");
  await expect(page.locator(".bubble")).toHaveText([
    "meet at the lake",
    "after unblock",
  ]);
  await menu.click();
  await pick("Clear all messages");
  await pick("Cancel");
  await expect(page.locator(".bubble")).toHaveCount(2);
  await menu.click();
  await pick("Clear all messages");
  await pick("Clear for me");
  await expect(page.locator(".bubble")).toHaveCount(0);
  await expect(other.locator(".bubble")).toHaveCount(3);
  await settings(page);
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await page.getByLabel("Login key file").setInputFiles(keys.get(page)!);
  await page.getByLabel("Password", { exact: true }).fill(pass);
  await page.getByRole("button", { name: "Unlock chats" }).click();
  await page.getByRole("button", { name: "Groups", exact: true }).click();
  await page.locator("aside .thread").click();
  await expect(page.locator(".bubble")).toHaveCount(0);
  await menu.click();
  await pick("Unpin chat");
  await expect(page.getByLabel("Pinned")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await settings(page);
  await page.getByRole("button", { name: "Light theme" }).click();
  await closeSettings(page);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await find(page);
  await search.focus();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("key-required login, live rename and encrypted backup to a fresh browser", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(60000);
  const pass = password();
  await page.goto("/");
  await start(page, "spruce", pass);
  const key = keys.get(page)!;
  const other = await context.newPage();
  await other.goto("/");
  await start(other, "cedar");
  for (const tab of [page, other]) await tab.locator(".person").click();
  const field = page.getByLabel("Message", { exact: true });
  await field.fill("backup test text");
  await field.press("Enter");
  await expect(other.locator(".bubble")).toHaveText("backup test text");
  await settings(page);
  await page.screenshot({
    path: "test-results/settings.png",
    animations: "disabled",
  });
  await page.getByText("Change username").click();
  await page.getByLabel("New username").fill("redwood");
  await page.getByLabel("Current password").fill(pass);
  await page.getByLabel("Confirm login key").setInputFiles(key);
  await page.getByText("Save username").click();
  await expect(other.locator(".contactName")).toContainText("@redwood");
  await settings(page);
  await page.getByText("Back up chats").click();
  await page.getByLabel("Current password").fill(pass);
  await page.getByLabel("Confirm login key").setInputFiles(key);
  const download = page.waitForEvent("download");
  await page.getByLabel("Require a separate backup code").check();
  await expect(page.getByLabel("New backup code")).toHaveCount(0);
  await page.getByLabel("Current password").fill(password());
  await page.getByText("Generate backup code").click();
  await expect(page.getByRole("status")).toContainText("Check your password");
  await expect(page.getByLabel("New backup code")).toHaveCount(0);
  await page.getByLabel("Current password").fill(pass);
  await page.getByText("Generate backup code").click();
  const extra = await page.getByLabel("New backup code").innerText();
  await expect(page.getByText("Save encrypted backup")).toBeDisabled();
  await page.getByLabel("I saved this backup code separately").check();
  await page.getByText("Save encrypted backup").click();
  const backup = await (await download).path();
  await closeSettings(page);
  await settings(page);
  await page.getByText("Portable login key").click();
  await page.getByLabel("Current password").fill(pass);
  await page.getByLabel("Confirm login key").setInputFiles(key);
  const updated = page.waitForEvent("download");
  await page.getByText("Save portable login key").click();
  const portable = await (await updated).path();
  await closeSettings(page);
  await settings(page);
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(page.getByText("Welcome back")).toBeVisible();
  await expect(page.getByLabel("Your handle")).toHaveCount(0);
  await page.getByLabel("Password", { exact: true }).fill(pass);
  await page.getByText("Unlock chats").click();
  await expect(page.getByRole("alert")).toContainText("private login key");
  await page.getByLabel("Login key file").setInputFiles(key);
  await expect(page.getByLabel("Encrypted backup file")).toHaveCount(0);
  await expect(page.getByText(/restore/i)).toHaveCount(0);
  await page.getByText("Unlock chats").click();
  await expect(page.locator("header")).toContainText("@redwood");
  const fresh = await browser.newPage();
  try {
    await fresh.goto(page.url());
    await fresh.getByText("Unlock", { exact: true }).click();
    await fresh.getByLabel("Password", { exact: true }).fill(pass);
    await fresh.getByLabel("Login key file").setInputFiles(portable);
    await fresh.getByText("Unlock chats").click();
    await expect(fresh.locator("header")).toContainText("@redwood");
    await expect(fresh.locator(".thread")).toHaveCount(0);
    await settings(fresh);
    await fresh.getByText("Restore chats").click();
    for (const message of [
      "Restored 1 message.",
      "Chats are already up to date.",
    ]) {
      await fresh.getByLabel("Encrypted backup file").setInputFiles(backup);
      await expect(fresh.getByText("Import messages")).toBeDisabled();
      await fresh.getByLabel("Current password").fill(pass);
      await fresh.getByLabel("Restore login key").setInputFiles(portable);
      await fresh.getByLabel("Separate backup code").fill(extra);
      await fresh.getByText("Import messages").click();
      await expect(fresh.getByRole("status")).toHaveText(message);
    }
    await closeSettings(fresh);
    await fresh.locator(".thread").click();
    await expect(fresh.locator(".bubble")).toHaveText("backup test text");
  } finally {
    await fresh.close();
  }
});

test("typing stops on pause, send, clear and block without saving drafts", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await page.goto("/");
  await start(page, "larch");
  await other.goto("/");
  await start(other, "willow");
  for (const tab of [page, other]) await tab.locator(".person").click();

  const field = other.getByLabel("Message", { exact: true });
  const bubble = page.getByRole("status", { name: "Contact is typing" });
  const revisions = () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const open = indexedDB.open("crypchat");
        open.onsuccess = () => resolve(open.result);
      });
      return new Promise<string[]>((resolve) => {
        const read = db.transaction("sealed").objectStore("sealed").getAll();
        read.onsuccess = () => resolve(read.result.map((row) => row.version));
      });
    });
  const before = await revisions();
  await field.fill("unsent draft");
  await expect(bubble).toBeVisible();
  await expect(page.getByRole("log")).not.toContainText("unsent draft");
  await page.screenshot({
    path: "test-results/typing.png",
    animations: "disabled",
  });
  await expect(bubble).toBeHidden({ timeout: 6000 });
  await field.fill("still here");
  await expect(bubble).toBeVisible();
  await field.clear();
  await expect(bubble).toBeHidden({ timeout: 2000 });
  expect(await revisions()).toEqual(before);
  await field.fill("sent");
  await expect(bubble).toBeVisible();
  await field.press("Enter");
  await expect(page.locator(".bubble")).toHaveText("sent");
  await expect(bubble).toBeHidden();
  await field.fill("another");
  await expect(bubble).toBeVisible();
  await page.locator(".contactName").click();
  await page.getByRole("button", { name: "Block", exact: true }).click();
  await expect(bubble).toBeHidden();
  await field.fill("blocked");
  await field.press("Enter");
  await expect(other.locator(".bubble")).toHaveCount(2);
  await expect(page.locator(".bubble")).toHaveCount(1);
  await expect(bubble).toBeHidden();
});

test("history retains reading position on receipt, navigation and loading earlier messages", async ({
  page,
  context,
}) => {
  test.setTimeout(100000);
  page.setDefaultTimeout(8000);
  const pass = password();
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto("/");
  await start(page, "birch", pass);
  const other = await context.newPage();
  await other.goto("/");
  await start(other, "reed");
  for (const tab of [page, other]) await tab.locator(".person").click();

  const send = async (i: number) => {
    const input = other.getByLabel("Message", { exact: true });
    await input.fill("Local history item " + i);
    await input.press("Enter");
    await expect(page.locator(".bubble").last()).toHaveText(
      "Local history item " + i,
    );
  };
  for (let i = 0; i < 62; i++) await send(i);
  const log = page.getByRole("log");
  // Simulate the reader in the foreground. Deliver the synthetic scroll event
  // before a pending receipt can trigger another render in a background tab.
  await page.bringToFront();
  await log.evaluate((el) => {
    el.scrollTop = 160;
    el.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(160);
  await send(62);
  expect(await log.evaluate((el) => el.scrollTop)).toBe(160);
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  await page.locator("aside .thread").first().click();
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(160);
  await settings(page);
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await page.getByLabel("Login key file").setInputFiles(keys.get(page)!);
  await page.getByLabel("Password", { exact: true }).fill(pass);
  await page.getByRole("button", { name: "Unlock chats" }).click();
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  await page.locator("aside .thread").filter({ hasText: "reed" }).click();
  await expect(page.locator(".bubble")).toHaveCount(60);
  await page.locator("section").evaluate(async (section) => {
    await Promise.all(section.getAnimations().map((a) => a.finished));
  });
  await log.evaluate((el) => (el.scrollTop = 0));
  const anchor = page.getByText("Local history item 3", { exact: true });
  const earlier = page.getByRole("button", { name: "Load earlier messages" });
  await expect(earlier).toBeInViewport({ ratio: 1 });
  const bounds = (await earlier.boundingBox())!;
  const y = (await anchor.boundingBox())!.y;
  // Locator.click can scroll the log before the pointer even goes down.
  await page.mouse.click(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await expect(page.locator(".bubble")).toHaveCount(63);
  expect(Math.abs((await anchor.boundingBox())!.y - y)).toBeLessThan(2);
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  await find(page);
  await page.getByLabel("Search chats and messages").fill("item 19");
  await page.locator(".hit").click();
  await expect(
    page.getByText("Local history item 19", { exact: true }),
  ).toBeInViewport();
});

test("private group queues a separate copy for a member who reopens the chat", async ({
  page,
  context,
}) => {
  test.setTimeout(80000);
  await page.goto("/");
  const wifi = await page.evaluate(async () =>
    Boolean(
      (await fetch("/", { method: "HEAD" })).headers.get("X-CrypChat-Relay"),
    ),
  );
  test.skip(!wifi, "Requires the pinned Wi-Fi client.");
  const pass = password();
  const member = await context.newPage();
  const offline = await context.newPage();
  await page.evaluate(() => {
    let memory = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          memory = value;
        },
        readText: async () => memory,
      },
    });
  });
  await start(page, "owner_test", pass);
  await page.getByRole("button", { name: "Groups", exact: true }).click();
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await page.getByLabel("Group name").fill("Three members");
  await page.getByLabel("Current password").fill(pass);
  await page.getByLabel("Group login key").setInputFiles(keys.get(page)!);
  await page.getByText("Create private group").click();
  await page.getByText("Group details", { exact: true }).click();
  await page.getByRole("button", { name: "Pin group", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unpin group" })).toBeVisible();
  await page.getByText("Copy private invitation").click();
  const invite = await page.evaluate(() => navigator.clipboard.readText());
  if (!invite.startsWith("group1.")) throw Error("Missing group invitation");
  for (const [n, tab] of [member, offline].entries()) {
    await tab.goto("/");
    await start(tab, "member_" + n);
    await tab.getByRole("button", { name: "Groups", exact: true }).click();
    await tab.getByRole("button", { name: "Join group", exact: true }).click();
    await tab.getByLabel("Private group invitation").fill(invite);
    await tab.getByText("Join private group").click();
    await expect(tab.locator(".roomStatus")).toContainText(
      /Connected|Awaiting owner approval/,
    );
    if ((await tab.locator(".roomStatus").innerText()).includes("Awaiting")) {
      const device = (await tab.locator(".roomStatus").innerText()).slice(-16);
      await expect(tab.getByLabel("Group message")).toHaveCount(0);
      await page
        .locator(".roster .row")
        .filter({ hasText: device })
        .getByText("Approve", { exact: true })
        .click();
    }
    await expect(tab.locator(".roomStatus")).toContainText("Connected");
    await expect(tab.getByText("Copy private invitation")).toHaveCount(0);
  }
  await offline.getByLabel("Close group").click();
  const input = page.getByLabel("Group message");
  await input.fill("Queued test line");
  await input.press("Enter");
  await expect(member.locator(".groupLine")).toContainText("Queued test line", {
    timeout: 10000,
  });
  await offline.locator(".thread").filter({ hasText: "Three members" }).click();
  await expect(offline.locator(".groupLine")).toContainText(
    "Queued test line",
    { timeout: 10000 },
  );
  await offline.locator(".groupLine button").first().click();
  await offline.getByRole("button", { name: "🔥", exact: true }).click();
  await expect(member.locator(".groupLine .waterFill")).toHaveText("🔥", {
    timeout: 10000,
  });
  await expect(page.locator(".groupLine .waterFill")).toHaveText("🔥", {
    timeout: 10000,
  });
  if (await page.locator(".roster").count()) {
    if (
      !(await page.locator(".roster").evaluate((el) => el.hasAttribute("open")))
    )
      await page.locator(".roster summary").click();
    await page
      .locator(".roster")
      .getByText("Remove", { exact: true })
      .first()
      .click();
    await page.getByText("Confirm removal").click();
    await expect(page.locator(".roster code")).toHaveCount(1);
    await expect(member.getByLabel("Group message")).toHaveCount(0, {
      timeout: 6000,
    });
  }
});

test("QR frames round-trip through a synthetic camera and release its track", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto("/");
  await start(page, "test_camera");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw Error("disabled during test");
        },
      },
    }),
  );
  const pair = page.getByText("Pair over Wi-Fi", { exact: true });
  test.skip(!(await pair.count()), "A Wi-Fi host is required");
  await pair.click();
  await page.getByText("Show QR", { exact: true }).click();
  const canvas = page.getByLabel("Invitation QR");
  await expect(canvas).toBeVisible();
  await page.evaluate(async () => {
    const output = document.createElement("canvas");
    output.width = output.height = 900;
    const ctx = output.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    const source =
      document.querySelector<HTMLCanvasElement>(".pairCodes canvas")!;
    const pieces = new Map<number, ImageData>();
    const clock = Date.now();
    while (Date.now() - clock < 18000) {
      const label = document
        .querySelector(".pairCodes dialog")!
        .textContent!.match(/Frame (\d+) of (\d+)/);
      if (label) {
        ctx.drawImage(source, 0, 0, 900, 900);
        pieces.set(+label[1], ctx.getImageData(0, 0, 900, 900));
        if (pieces.size === +label[2]) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 125));
    }
    if (pieces.size < 2) throw Error("Missing QR frames");
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        const stream = output.captureStream(20);
        const track = stream.getVideoTracks()[0];
        let i = 0;
        const frames = Array.from(pieces.values());
        const t = setInterval(() => {
          if (track.readyState === "ended") {
            clearInterval(t);
            document.body.dataset.stopped = "yes";
            return;
          }
          ctx.putImageData(frames[i++ % frames.length], 0, 0);
        }, 400);
        return stream;
      },
    });
  });
  await page.getByText("Close QR").click();
  await page.getByText("Scan QR", { exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-stopped", "yes", {
    timeout: 20000,
  });
  await page.getByText("Copy Wi-Fi invitation", { exact: true }).click();
  const same = await page.evaluate(() => {
    const val = (label: string) =>
      document.querySelector<HTMLTextAreaElement>(
        '[aria-label="' + label + '"]',
      )?.value;
    return (
      !!val("Their Wi-Fi invitation") &&
      val("Their Wi-Fi invitation") === val("Copy Wi-Fi invitation")
    );
  });
  expect(same).toBe(true);
});

test("manual lock is the default and direct relay policies persist", async ({
  page,
}) => {
  await page.goto("/");
  await start(page, "manual_lock");
  await settings(page);
  await expect(
    page.getByRole("combobox", { name: "Auto-lock", exact: true }),
  ).toHaveValue("0");
  const ttl = page.getByLabel("Undelivered direct messages");
  const idle = page.getByLabel("Remove inactive direct registration");
  await ttl.selectOption("3600");
  await idle.selectOption("86400");
  await page.evaluate(() => {
    const later = Date.now() + 600000;
    Date.now = () => later;
    window.dispatchEvent(new Event("focus"));
  });
  await closeSettings(page);
  await settings(page);
  await expect(ttl).toHaveValue("3600");
  await expect(idle).toHaveValue("86400");
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(page.getByText("Welcome back")).toBeVisible();
});
