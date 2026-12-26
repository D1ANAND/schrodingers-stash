import { test, expect } from "@playwright/test";

test.describe("VaultMux 4-View Dashboard E2E", () => {
  test("Paywall Playground executes 402 challenge & wallet controls", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /x402 \/ MPP API Paywall Playground/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Connect Varial/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Connect Freighter/i })).toBeVisible();

    await page.getByRole("button", { name: "Call Protected API" }).click();
    await expect(page.getByText(/WWW-Authenticate \(MPP Adapter\)/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Decoded PAYMENT-REQUIRED/i)).toBeVisible();
  });

  test("Muxed Vault Dashboard renders live Supabase agents and vault balances", async ({ page }) => {
    await page.goto("/vault");
    await expect(page.getByRole("heading", { name: /CAP-84 Shared Muxed Vault/i })).toBeVisible();
    await expect(page.getByText("inference-router-alpha")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/On-chain liability \(deposit_muxed\)/i).first()).toBeVisible();
    await expect(page.getByText(/Indexed x402 inflows/i).first()).toBeVisible();
  });

  test("ML-DSA Batch Payout Console renders composer and payload meter", async ({ page }) => {
    await page.goto("/payouts");
    await expect(page.getByRole("heading", { name: /ML-DSA-65 Batched Payout Console/i })).toBeVisible();
    await expect(page.getByText(/3\/10 Recipients/i)).toBeVisible();
    await expect(page.getByText(/1,952 B/)).toBeVisible();
    await expect(page.getByText(/3,309 B/)).toBeVisible();
  });

  test("Chain-Wide Explorer shows honest empty state for 0 MPP rows and facilitator registry", async ({
    page,
  }) => {
    await page.goto("/explorer");
    await expect(page.getByRole("heading", { name: /Chain-Wide x402 \/ MPP Explorer/i })).toBeVisible();

    await page.getByLabel("Filter by protocol").selectOption("MPP");
    await expect(
      page.getByText(/0 MPP transactions — No live MPP traffic detected on Stellar Testnet yet\./i)
    ).toBeVisible({ timeout: 10_000 });

    await expect(page.getByText(/Verified x402 \/ VaultMux Facilitator Registry/i)).toBeVisible();
  });
});
