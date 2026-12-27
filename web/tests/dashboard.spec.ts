import { test, expect } from "@playwright/test";

test.describe("Schrödinger's Stash 4-View Dashboard E2E", () => {
  test("Paywall Playground executes 402 challenge & conditional wallet controls", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /x402 \/ MPP API Paywall Playground/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Connect Varial/i })).toBeVisible();

    await page.getByRole("button", { name: /Agent-to-Agent/i }).click();
    await expect(page.getByRole("button", { name: /Connect Varial/i })).toHaveCount(0);

    await page.getByRole("button", { name: /Real Wallet Sign/i }).click();
    await expect(page.getByRole("button", { name: /Connect Varial/i })).toBeVisible();

    await page.getByRole("button", { name: "Call Protected API" }).click();
    await expect(page.getByText(/WWW-Authenticate \(MPP Adapter\)/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Decoded PAYMENT-REQUIRED/i)).toBeVisible();
  });

  test("Paywall Playground MPP streaming tab renders live channel state", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("tab", { name: /Pay-Per-Token Stream \(MPP\)/i }).click();
    await expect(page.getByText(/0 on-chain txs during stream/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: /Start Metered Stream/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Close & Settle Channel On-Chain/i })).toBeVisible();
    await expect(page.getByText(/MPP Channel ·/i)).toBeVisible({ timeout: 15_000 });
  });

  test("Muxed Vault Dashboard renders live Supabase agents and vault balances", async ({ page }) => {
    await page.goto("/vault");
    await expect(page.getByRole("heading", { name: /CAP-84 Shared Muxed Vault/i })).toBeVisible();
    await expect(page.getByText("inference-router-alpha", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/On-chain liability \(deposit_muxed\)/i).first()).toBeVisible();
    await expect(page.getByText(/Indexed x402 inflows/i).first()).toBeVisible();
  });

  test("ML-DSA Batch Payout Console renders composer, spec payload meter, and live/empty receipt", async ({
    page,
  }) => {
    await page.goto("/payouts");
    await expect(page.getByRole("heading", { name: /ML-DSA-65 Batched Payout Console/i })).toBeVisible();
    await expect(page.getByText(/3\/10 Recipients/i)).toBeVisible();
    await expect(page.getByText(/1,952 B/)).toBeVisible();
    await expect(page.getByText(/3,309 B/)).toBeVisible();
    await expect(page.getByText(/Ref #6456242/i)).toHaveCount(0);
    await expect(page.getByText(/Execution receipt/i)).toBeVisible();
    await expect(
      page.getByText(/Latest indexed payout|No payout executed in this session yet\./i)
    ).toBeVisible({ timeout: 15_000 });
  });

  test("Chain-Wide Explorer shows real MPP rows or honest empty state and facilitator registry", async ({
    page,
  }) => {
    await page.goto("/explorer");
    await expect(page.getByRole("heading", { name: /Chain-Wide x402 \/ MPP Explorer/i })).toBeVisible();

    await page.getByRole("group", { name: "Filter by protocol" }).getByRole("button", { name: "MPP", exact: true }).click();
    await expect(
      page
        .locator("tbody tr")
        .filter({ hasText: "MPP" })
        .or(page.getByText(/0 MPP transactions — No live MPP traffic detected on Stellar Testnet yet\./i))
        .first()
    ).toBeVisible({ timeout: 10_000 });

    await expect(page.getByText(/Verified x402 \/ VaultMux Facilitator Registry/i)).toBeVisible();
  });
});
