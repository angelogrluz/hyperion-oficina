-- Incremental company state save: updates/deletes only changed rows instead of rewriting all ~5,000 rows on every save.
-- Keeps the exact same membership authorization and optimistic state_revision lock as save_company_state.

create or replace function public.save_company_state_delta(payload jsonb)
 returns bigint
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  cid uuid;
  rev bigint;
  expected bigint;
  del_ids text[];
begin
  select m.company_id into cid
  from public.memberships m
  join public.companies c on c.id = m.company_id and c.status = 'active'
  where m.user_id = auth.uid()
    and m.active
  order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end
  limit 1;
  if cid is null then
    raise exception 'A oficina ainda não está ativa';
  end if;

  select state_revision into rev from public.companies where id = cid for update;
  if rev is null then
    rev := 0;
  end if;
  if payload->>'baseRevision' is null or payload->>'baseRevision' !~ '^[0-9]+$' then
    raise exception 'revision desatualizada';
  end if;
  expected := (payload->>'baseRevision')::bigint;
  if expected is distinct from rev then
    raise exception 'revision desatualizada';
  end if;

  -- 1. Targeted deletes (children before parents for FK safety)
  if payload ? 'invoiceLogs' and jsonb_array_length(coalesce(payload#>'{invoiceLogs,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{invoiceLogs,delete}') as x;
    delete from public.invoice_logs where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'lines' and jsonb_array_length(coalesce(payload#>'{lines,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{lines,delete}') as x;
    delete from public.doc_lines where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'purchaseLines' and jsonb_array_length(coalesce(payload#>'{purchaseLines,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{purchaseLines,delete}') as x;
    delete from public.purchase_lines where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'appointments' and jsonb_array_length(coalesce(payload#>'{appointments,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{appointments,delete}') as x;
    delete from public.appointments where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'orders' and jsonb_array_length(coalesce(payload#>'{orders,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{orders,delete}') as x;
    delete from public.orders where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'quotes' and jsonb_array_length(coalesce(payload#>'{quotes,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{quotes,delete}') as x;
    delete from public.quotes where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'purchases' and jsonb_array_length(coalesce(payload#>'{purchases,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{purchases,delete}') as x;
    delete from public.purchases where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'vehicles' and jsonb_array_length(coalesce(payload#>'{vehicles,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{vehicles,delete}') as x;
    delete from public.vehicles where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'clients' and jsonb_array_length(coalesce(payload#>'{clients,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{clients,delete}') as x;
    delete from public.clients where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'articles' and jsonb_array_length(coalesce(payload#>'{articles,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{articles,delete}') as x;
    delete from public.articles where company_id = cid and id = any(del_ids);
  end if;

  if payload ? 'suppliers' and jsonb_array_length(coalesce(payload#>'{suppliers,delete}', '[]'::jsonb)) > 0 then
    select array_agg(x) into del_ids from jsonb_array_elements_text(payload#>'{suppliers,delete}') as x;
    delete from public.suppliers where company_id = cid and id = any(del_ids);
  end if;

  -- 2. Targeted upserts (parents before children for FK safety)
  if payload ? 'clients' and jsonb_array_length(coalesce(payload#>'{clients,upsert}', '[]'::jsonb)) > 0 then
    insert into public.clients (company_id, id, name, nif, phone, email, address, postal_code, city, notes, created_at, updated_at)
    select cid, x.id, coalesce(x.name, ''), coalesce(x.nif, ''), coalesce(x.phone, ''), coalesce(x.email, ''), coalesce(x.address, ''), coalesce(x."postalCode", ''), coalesce(x.city, ''), coalesce(x.notes, ''), coalesce(x."createdAt"::timestamptz, now()), coalesce(x."updatedAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{clients,upsert}') as x(id text, name text, nif text, phone text, email text, address text, "postalCode" text, city text, notes text, "createdAt" text, "updatedAt" text)
    on conflict (company_id, id) do update set
      name = excluded.name, nif = excluded.nif, phone = excluded.phone, email = excluded.email,
      address = excluded.address, postal_code = excluded.postal_code, city = excluded.city,
      notes = excluded.notes, updated_at = excluded.updated_at;
  end if;

  if payload ? 'vehicles' and jsonb_array_length(coalesce(payload#>'{vehicles,upsert}', '[]'::jsonb)) > 0 then
    insert into public.vehicles (company_id, id, client_id, plate, brand, model, version, year, vin, engine, engine_code, oil, next_inspection, next_service, km, fuel, created_at, updated_at)
    select cid, x.id, x."clientId", coalesce(x.plate, ''), coalesce(x.brand, ''), coalesce(x.model, ''), coalesce(x.version, ''), x.year, coalesce(x.vin, ''), coalesce(x.engine, ''), coalesce(x."engineCode", ''), coalesce(x.oil, ''), coalesce(x."nextInspection", ''), coalesce(x."nextService", ''), coalesce(x.km, 0), coalesce(x.fuel, ''), coalesce(x."createdAt"::timestamptz, now()), coalesce(x."updatedAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{vehicles,upsert}') as x(id text, "clientId" text, plate text, brand text, model text, version text, year int, vin text, engine text, "engineCode" text, oil text, "nextInspection" text, "nextService" text, km int, fuel text, "createdAt" text, "updatedAt" text)
    on conflict (company_id, id) do update set
      client_id = excluded.client_id, plate = excluded.plate, brand = excluded.brand, model = excluded.model,
      version = excluded.version, year = excluded.year, vin = excluded.vin, engine = excluded.engine,
      engine_code = excluded.engine_code, oil = excluded.oil, next_inspection = excluded.next_inspection,
      next_service = excluded.next_service, km = excluded.km, fuel = excluded.fuel, updated_at = excluded.updated_at;
  end if;

  if payload ? 'articles' and jsonb_array_length(coalesce(payload#>'{articles,upsert}', '[]'::jsonb)) > 0 then
    insert into public.articles (company_id, id, ref, description, family, cost_price, last_cost, margin_percent, vat_rate, stock_qty, min_stock, is_oil, active, created_at, updated_at)
    select cid, x.id, coalesce(x.ref, ''), coalesce(x.description, ''), coalesce(x.family, ''), coalesce(x."costPrice", 0), x."lastCost", coalesce(x."marginPercent", 0), coalesce(x."vatRate", 23), coalesce(x."stockQty", 0), coalesce(x."minStock", 0), coalesce(x."isOil", false), coalesce(x.active, true), coalesce(x."createdAt"::timestamptz, now()), coalesce(x."updatedAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{articles,upsert}') as x(id text, ref text, description text, family text, "costPrice" numeric, "lastCost" numeric, "marginPercent" numeric, "vatRate" numeric, "stockQty" numeric, "minStock" numeric, "isOil" boolean, active boolean, "createdAt" text, "updatedAt" text)
    on conflict (company_id, id) do update set
      ref = excluded.ref, description = excluded.description, family = excluded.family,
      cost_price = excluded.cost_price, last_cost = excluded.last_cost, margin_percent = excluded.margin_percent,
      vat_rate = excluded.vat_rate, stock_qty = excluded.stock_qty, min_stock = excluded.min_stock,
      is_oil = excluded.is_oil, active = excluded.active, updated_at = excluded.updated_at;
  end if;

  if payload ? 'suppliers' and jsonb_array_length(coalesce(payload#>'{suppliers,upsert}', '[]'::jsonb)) > 0 then
    insert into public.suppliers (company_id, id, name, nif, phone, email, address, notes, created_at, updated_at)
    select cid, x.id, coalesce(x.name, ''), coalesce(x.nif, ''), coalesce(x.phone, ''), coalesce(x.email, ''), coalesce(x.address, ''), coalesce(x.notes, ''), coalesce(x."createdAt"::timestamptz, now()), coalesce(x."updatedAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{suppliers,upsert}') as x(id text, name text, nif text, phone text, email text, address text, notes text, "createdAt" text, "updatedAt" text)
    on conflict (company_id, id) do update set
      name = excluded.name, nif = excluded.nif, phone = excluded.phone, email = excluded.email,
      address = excluded.address, notes = excluded.notes, updated_at = excluded.updated_at;
  end if;

  if payload ? 'orders' and jsonb_array_length(coalesce(payload#>'{orders,upsert}', '[]'::jsonb)) > 0 then
    insert into public.orders (company_id, id, number, client_id, vehicle_id, date_in, date_out, km, km_out, problem, status, approval, approval_at, notes, invoice_number, invoice_provider, invoice_issued_at, invoice_simulated, invoice_url, payment_method, paid_at, quote_number, quote_url, quote_id, created_at, updated_at)
    select cid, x.id, coalesce(x.number, ''), x."clientId", x."vehicleId", coalesce(x."dateIn"::timestamptz, now()), x."dateOut"::timestamptz, coalesce(x.km, 0), x."kmOut", coalesce(x.problem, ''), coalesce(x.status, 'aberta'), coalesce(x.approval, 'aguarda'), x."approvalAt"::timestamptz, coalesce(x.notes, ''), x."invoiceNumber", x."invoiceProvider", x."invoiceIssuedAt"::timestamptz, coalesce(x."invoiceSimulated", false), x."invoiceUrl", x."paymentMethod", x."paidAt"::timestamptz, x."quoteNumber", x."quoteUrl", x."quoteId", coalesce(x."createdAt"::timestamptz, now()), coalesce(x."updatedAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{orders,upsert}') as x(id text, number text, "clientId" text, "vehicleId" text, "dateIn" text, "dateOut" text, km int, "kmOut" int, problem text, status text, approval text, "approvalAt" text, notes text, "invoiceNumber" text, "invoiceProvider" text, "invoiceIssuedAt" text, "invoiceSimulated" boolean, "invoiceUrl" text, "paymentMethod" text, "paidAt" text, "quoteNumber" text, "quoteUrl" text, "quoteId" text, "createdAt" text, "updatedAt" text)
    on conflict (company_id, id) do update set
      number = excluded.number, client_id = excluded.client_id, vehicle_id = excluded.vehicle_id,
      date_in = excluded.date_in, date_out = excluded.date_out, km = excluded.km, km_out = excluded.km_out,
      problem = excluded.problem, status = excluded.status, approval = excluded.approval,
      approval_at = excluded.approval_at, notes = excluded.notes, invoice_number = excluded.invoice_number,
      invoice_provider = excluded.invoice_provider, invoice_issued_at = excluded.invoice_issued_at,
      invoice_simulated = excluded.invoice_simulated, invoice_url = excluded.invoice_url,
      payment_method = excluded.payment_method, paid_at = excluded.paid_at,
      quote_number = excluded.quote_number, quote_url = excluded.quote_url, quote_id = excluded.quote_id,
      updated_at = excluded.updated_at;
  end if;

  if payload ? 'quotes' and jsonb_array_length(coalesce(payload#>'{quotes,upsert}', '[]'::jsonb)) > 0 then
    insert into public.quotes (company_id, id, number, client_id, vehicle_id, date, valid_until, km, problem, status, notes, created_at, updated_at)
    select cid, x.id, coalesce(x.number, ''), x."clientId", x."vehicleId", coalesce(x.date::timestamptz, now()), x."validUntil"::timestamptz, coalesce(x.km, 0), coalesce(x.problem, ''), coalesce(x.status, 'aberto'), coalesce(x.notes, ''), coalesce(x."createdAt"::timestamptz, now()), coalesce(x."updatedAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{quotes,upsert}') as x(id text, number text, "clientId" text, "vehicleId" text, date text, "validUntil" text, km int, problem text, status text, notes text, "createdAt" text, "updatedAt" text)
    on conflict (company_id, id) do update set
      number = excluded.number, client_id = excluded.client_id, vehicle_id = excluded.vehicle_id,
      date = excluded.date, valid_until = excluded.valid_until, km = excluded.km,
      problem = excluded.problem, status = excluded.status, notes = excluded.notes, updated_at = excluded.updated_at;
  end if;

  if payload ? 'purchases' and jsonb_array_length(coalesce(payload#>'{purchases,upsert}', '[]'::jsonb)) > 0 then
    insert into public.purchases (company_id, id, date, supplier_id, document_type, invoice_number, payment_method, voided, voided_at, created_at)
    select cid, x.id, coalesce(x.date::timestamptz, now()), x."supplierId", coalesce(x."documentType", ''), coalesce(x."invoiceNumber", ''), coalesce(x."paymentMethod", ''), coalesce(x.voided, false), x."voidedAt"::timestamptz, coalesce(x."createdAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{purchases,upsert}') as x(id text, date text, "supplierId" text, "documentType" text, "invoiceNumber" text, "paymentMethod" text, voided boolean, "voidedAt" text, "createdAt" text)
    on conflict (company_id, id) do update set
      date = excluded.date, supplier_id = excluded.supplier_id, document_type = excluded.document_type,
      invoice_number = excluded.invoice_number, payment_method = excluded.payment_method,
      voided = excluded.voided, voided_at = excluded.voided_at;
  end if;

  if payload ? 'lines' and jsonb_array_length(coalesce(payload#>'{lines,upsert}', '[]'::jsonb)) > 0 then
    insert into public.doc_lines (company_id, id, order_id, quote_id, kind, description, quantity, unit_price, unit_cost, discount_percent, vat_rate, internal_note, article_id, ref, position, stock_entry)
    select cid, x.id, x."orderId", x."quoteId", coalesce(x.kind, 'peca'), coalesce(x.description, ''), coalesce(x.quantity, 0), coalesce(x."unitPrice", 0), coalesce(x."unitCost", 0), coalesce(x."discountPercent", 0), coalesce(x."vatRate", 23), coalesce(x."internalNote", ''), x."articleId", coalesce(x.ref, ''), coalesce(x.position, 0), x."stockEntry"
    from jsonb_to_recordset(payload#>'{lines,upsert}') as x(id text, "orderId" text, "quoteId" text, kind text, description text, quantity numeric, "unitPrice" numeric, "unitCost" numeric, "discountPercent" numeric, "vatRate" numeric, "internalNote" text, "articleId" text, ref text, position int, "stockEntry" jsonb)
    on conflict (company_id, id) do update set
      order_id = excluded.order_id, quote_id = excluded.quote_id, kind = excluded.kind,
      description = excluded.description, quantity = excluded.quantity, unit_price = excluded.unit_price,
      unit_cost = excluded.unit_cost, discount_percent = excluded.discount_percent, vat_rate = excluded.vat_rate,
      internal_note = excluded.internal_note, article_id = excluded.article_id, ref = excluded.ref,
      position = excluded.position, stock_entry = excluded.stock_entry;
  end if;

  if payload ? 'purchaseLines' and jsonb_array_length(coalesce(payload#>'{purchaseLines,upsert}', '[]'::jsonb)) > 0 then
    insert into public.purchase_lines (company_id, id, purchase_id, article_id, tipologia, ref, description, quantity, cost, vat_rate, margin, position, stock_before, cost_before)
    select cid, x.id, x."purchaseId", x."articleId", coalesce(x.tipologia, ''), coalesce(x.ref, ''), coalesce(x.description, ''), coalesce(x.quantity, 0), coalesce(x.cost, 0), coalesce(x."vatRate", 23), coalesce(x.margin, 0), coalesce(x.position, 0), coalesce(x."stockBefore", 0), coalesce(x."costBefore", 0)
    from jsonb_to_recordset(payload#>'{purchaseLines,upsert}') as x(id text, "purchaseId" text, "articleId" text, tipologia text, ref text, description text, quantity numeric, cost numeric, "vatRate" numeric, margin numeric, position int, "stockBefore" numeric, "costBefore" numeric)
    on conflict (company_id, id) do update set
      purchase_id = excluded.purchase_id, article_id = excluded.article_id, tipologia = excluded.tipologia,
      ref = excluded.ref, description = excluded.description, quantity = excluded.quantity, cost = excluded.cost,
      vat_rate = excluded.vat_rate, margin = excluded.margin, position = excluded.position,
      stock_before = excluded.stock_before, cost_before = excluded.cost_before;
  end if;

  if payload ? 'appointments' and jsonb_array_length(coalesce(payload#>'{appointments,upsert}', '[]'::jsonb)) > 0 then
    insert into public.appointments (company_id, id, starts_at, ends_at, client_id, vehicle_id, title, notes, order_id, created_at, updated_at)
    select cid, x.id, x."startsAt"::timestamptz, x."endsAt"::timestamptz, x."clientId", x."vehicleId", coalesce(x.title, ''), coalesce(x.notes, ''), x."orderId", coalesce(x."createdAt"::timestamptz, now()), coalesce(x."updatedAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{appointments,upsert}') as x(id text, "startsAt" text, "endsAt" text, "clientId" text, "vehicleId" text, title text, notes text, "orderId" text, "createdAt" text, "updatedAt" text)
    on conflict (company_id, id) do update set
      starts_at = excluded.starts_at, ends_at = excluded.ends_at, client_id = excluded.client_id,
      vehicle_id = excluded.vehicle_id, title = excluded.title, notes = excluded.notes,
      order_id = excluded.order_id, updated_at = excluded.updated_at;
  end if;

  if payload ? 'invoiceLogs' and jsonb_array_length(coalesce(payload#>'{invoiceLogs,upsert}', '[]'::jsonb)) > 0 then
    insert into public.invoice_logs (company_id, id, order_id, provider_id, provider_label, simulated, document_number, request_json, response_json, created_at)
    select cid, x.id, x."orderId", coalesce(x."providerId", ''), coalesce(x."providerLabel", ''), coalesce(x.simulated, true), coalesce(x."documentNumber", ''), case when coalesce(x."requestJson", '') = '' then '{}'::jsonb else x."requestJson"::jsonb end, case when coalesce(x."responseJson", '') = '' then '{}'::jsonb else x."responseJson"::jsonb end, coalesce(x."createdAt"::timestamptz, now())
    from jsonb_to_recordset(payload#>'{invoiceLogs,upsert}') as x(id text, "orderId" text, "providerId" text, "providerLabel" text, simulated boolean, "documentNumber" text, "requestJson" text, "responseJson" text, "createdAt" text)
    on conflict (company_id, id) do update set
      order_id = excluded.order_id, provider_id = excluded.provider_id, provider_label = excluded.provider_label,
      simulated = excluded.simulated, document_number = excluded.document_number,
      request_json = excluded.request_json, response_json = excluded.response_json;
  end if;

  update public.companies set state_revision = rev + 1 where id = cid;
  return rev + 1;
end;
$function$;

revoke all on function public.save_company_state_delta(jsonb) from public;
grant execute on function public.save_company_state_delta(jsonb) to authenticated;
