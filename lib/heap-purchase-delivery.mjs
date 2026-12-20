export async function deliverPurchase(db,checkoutHash) {
  if(process.env.VERCEL_ENV!=='preview'||process.env.HEAP_PURCHASE_DEV_ENABLED!=='true'||process.env.HEAP_PURCHASE_DELIVERY_DEV_ENABLED!=='true') return 'disabled';
  const {data:claim,error}=await db.rpc('heap_purchase_dev_claim',{p_checkout_hash:checkoutHash});
  if(error) throw new Error('Purchase claim unavailable');
  if(!claim) return 'not_claimed';
  const ledger=db.from('heap_purchase_dev_deliveries');
  async function mark(status) {
    const {data,error}=await ledger.update({status,updated_at:new Date().toISOString()}).eq('order_hash',claim.order_hash).eq('status','pending').select('order_hash').single();
    if(error||!data) throw new Error('Purchase ledger update unavailable');
  }
  try {
    const {data:active,error:lookupError}=await db.from('heap_purchase_dev_attributions').select('reference_hash').eq('checkout_hash',checkoutHash).is('revoked_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
    if(lookupError||!active) { await mark('uncertain'); return 'uncertain'; }
    const {data:ref,error:refError}=await db.from('heap_checkout_dev_references').select('reference_hash').eq('reference_hash',active.reference_hash).gt('expires_at',new Date().toISOString()).maybeSingle();
    if(refError||!ref) { await mark('uncertain'); return 'uncertain'; }
    const response=await fetch('https://heapanalytics.com/api/track',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(8000),body:JSON.stringify({app_id:'1742238913',user_id:claim.heap_user_id,event:'Store - Purchase Completed',idempotency_key:'ns-dev-purchase-'+claim.order_hash,properties:{order_value:claim.order_value,currency:claim.currency,item_count:claim.item_count,is_preorder:claim.is_preorder,discount_amount:claim.discount_amount,source:'verified_test_order_dev'}})});
    await mark(response.ok?'delivered':'uncertain');
    return response.ok?'delivered':'uncertain';
  } catch (_) {
    try { await mark('uncertain'); } catch (_) { /* Pending suppresses retries. */ }
    return 'uncertain';
  }
}
