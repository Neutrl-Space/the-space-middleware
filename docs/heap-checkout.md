# Heap checkout analytics

Status: experimental; do not connect production pixel or merge until validated.

## Development validation

Use a non-identifying synthetic cart attribute `ns_heap_probe` with value `development-test`. In a Shopify pixel test session, inspect checkout_started for the presence of this attribute only. Do not log checkout payloads or customer information. Remove the probe from the cart after testing. Confirm whether the attribute appears in checkout and order summaries before choosing a transport for real identifiers.

## Release gates

- Verify checkout attribute transport and visibility, including accelerated checkout.
- Verify analytics consent and withdrawal on both storefront and checkout; audit existing Heap SDK initialization separately.
- Do not trust browser-provided environment IDs or treat a signed identity as proof of purchase.
- Use a separate development endpoint and server-configured Heap environment; keep production disabled by default.
- Validate and rate-limit public requests, avoid logging identifiers, and deduplicate events.
- Verify purchases against trusted Shopify order data before forwarding authoritative purchase events.
- Verify identity continuity, event delivery and failure isolation on a real test device.

No endpoint or active pixel is introduced by this document.
