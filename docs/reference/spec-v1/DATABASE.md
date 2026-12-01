# DATABASE — Supabase/PostgreSQL 初始設計

## 原則
- 地點統一使用 venues。
- 行政區、地點、攤販、活動、費用分離。
- 主鍵使用 UUID。
- 座標以 PostGIS geography(Point,4326) 優先；若尚未啟用PostGIS，先以longitude/latitude欄位並預留轉換。
- 所有資料有 created_at/updated_at；公開資料有 source_id、verification_status、last_verified_at。
- RLS預設拒絕，依角色/資料狀態授權。

## Tables

### counties
id, name, county_code, geometry, sort_order

### districts
id, county_id FK, name, district_code, geometry, sort_order

### venue_categories
id, slug, name, icon_key, sort_order

### venues
id, name, category_id FK, county_id FK, district_id FK, address, latitude, longitude, geom, description, phone, website_url, operating_status, verification_status, source_id FK, last_verified_at, created_by FK, created_at, updated_at

### venue_schedules
id, venue_id FK, day_of_week, start_time, end_time, schedule_note, valid_from, valid_to

### fee_plans
id, venue_id FK, title, fee_amount, currency, billing_unit, stall_width, stall_depth, power_available, water_available, fee_includes, restrictions, valid_from, valid_to, source_id FK, verification_status, last_verified_at, created_at, updated_at

### events
id, venue_id FK nullable, title, event_type, description, start_date, end_date, lunar_date_text, recruitment_status, application_start, application_end, organizer, contact, application_url, source_id FK, verification_status, last_verified_at

### temples
id, venue_id FK, principal_deity, temple_description

### temple_events
id, temple_id FK, event_id FK nullable, title, lunar_month, lunar_day, event_date, recurrence_rule, notes

### vendor_categories
id, slug, name, icon_key, parent_id nullable, sort_order

### vendors
id, name, category_id FK, description, phone, social_url, verification_status, source_id FK, last_verified_at, created_by FK, created_at, updated_at

### venue_stalls
id, venue_id FK, vendor_id FK nullable, stall_code, zone, x_position, y_position, map_version, notes, active_from, active_to

### vendor_products
id, vendor_id FK, name, description, price_amount, price_unit, photo_url, last_verified_at

### photos
id, owner_type, owner_id, storage_path, caption, uploaded_by FK, moderation_status, created_at

### sources
id, source_type, source_name, source_url, contact_note, source_description, created_at

### favorites
id, user_id FK, target_type, target_id, created_at; unique(user_id,target_type,target_id)

### submissions
id, user_id FK, target_type, target_id nullable, submission_type, payload jsonb, status, reviewer_id FK nullable, review_note, created_at, reviewed_at

### reviews
id, user_id FK, target_type, target_id, rating, comment, moderation_status, created_at

### notifications
id, user_id FK, title, body, target_type, target_id, read_at, created_at

### profiles
id (auth.users FK), display_name, avatar_url, role, created_at, updated_at

## 初始索引
- venues(county_id,district_id,category_id)
- venues(latitude,longitude) 或 PostGIS GIST index
- venues(name)
- events(start_date,end_date)
- vendors(category_id)
- submissions(status,created_at)
- favorites(user_id)

## RLS概念
- profiles：本人可更新有限欄位；管理者可管理。
- venues/events/vendors：公開讀取已核准資料；投稿者不能直接改公開資料。
- submissions：投稿者讀取本人；管理者審核；新增須登入。
- favorites：本人CRUD。
- reviews：本人新增/修改有限範圍，管理者可審核。
- photos：限制檔案大小、格式、owner及審核狀態。
- 管理員權限需由安全的伺服端/資料庫角色控制，不可僅依前端隱藏按鈕。

## Migration
每次Schema變更必須建立 migration；不得在production直接手動修改而不記錄。
