// Server-side only. Never import this adapter into storefront code.
export function createCheckoutReferenceStore(supabase, mode = 'dev') {
  if (!['dev', 'prod'].includes(mode)) throw new Error('Invalid checkout storage environment');
  const references = `heap_checkout_${mode}_references`;
  return {
    async consumeRateLimit(key, limit, seconds) {
      const { data, error } = await supabase.rpc(`heap_checkout_${mode}_consume_rate`, {
        p_key: key, p_limit: limit, p_seconds: seconds
      });
      if (error) throw new Error('Checkout rate limit unavailable');
      return data === true;
    },
    async insert({ referenceHash, userId, expiresAt }) {
      const { error } = await supabase.from(references).insert({
        reference_hash: referenceHash, heap_user_id: userId,
        expires_at: new Date(expiresAt).toISOString()
      });
      if (error) throw new Error('Checkout reference storage unavailable');
    },
    async find(referenceHash) {
      const { data, error } = await supabase.from(references)
        .select('heap_user_id,expires_at').eq('reference_hash', referenceHash).maybeSingle();
      if (error) throw new Error('Checkout reference lookup unavailable');
      return data ? { userId: data.heap_user_id, expiresAt: Date.parse(data.expires_at) } : null;
    },
    async revoke(referenceHash) {
      const { error } = await supabase.from(references).delete().eq('reference_hash', referenceHash);
      if (error) throw new Error('Checkout reference revocation unavailable');
    }
  };
}
