-- نموذج الأسعار: خانتان (منزلي/حضوري) + قائمة ملاحظات (أول تعامل / سعر خاص)
alter table public.advertiser_prices
  add column slot text not null default 'note' check (slot in ('home','onsite','note')),
  add column note_label text check (note_label in ('first_deal','special'));

alter table public.advertiser_prices
  add constraint advertiser_prices_label_only_for_notes check (note_label is null or slot = 'note');

-- سعر معتمد واحد فقط لكل خانة لكل معلن (اعتماد سعر جديد يتطلب إخراج القديم من الاعتماد أولًا)
create unique index advertiser_prices_one_approved_per_slot_uq
  on public.advertiser_prices (advertiser_id, slot)
  where verification = 'approved' and slot in ('home','onsite');

create index on public.advertiser_prices (advertiser_id, slot);
