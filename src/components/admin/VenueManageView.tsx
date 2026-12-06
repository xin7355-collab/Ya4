/**
 * 場地管理頁的內容：基本資料（可「修改基本資料」）、別名與簡介（可「修改別名與簡介」）、
 * 位置（「改位置」「改行政區」；在區界外時「位置沒錯」，VenueLocationCard）、
 * 上線門檻三項（＋「確認資料仍正確」）、營業時段（可新增、現行與
 * 還沒開始的時段可「修改／結束這個時段」）、休市（可新增、還沒結束的可「取消這段休市」，ManagedClosureCard）、
 * 攤位費（可新增、現行與未來的方案可「修改這個方案」）、招商（可新增、
 * 每筆可「更新這筆」）、每一筆時段／方案／招商的「刪除（建錯了）」、公開狀態（發佈／改回草稿與「下架」入口，VenueStatusCard）。
 * 三項狀態用 factStatesOfVenue 算，規則與場地清單（伺服器 admin_list_venues）相同，兩邊不會對不上。
 * 「確認資料仍正確」放在資料完整度卡片：要更新的時候，下一步就在狀態旁邊（一通電話問完，一次勾選多筆）。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleAlert, CircleCheck, CirclePlus, ListChecks, Pencil } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { LEGAL_BASIS } from '@/constants/kinds';
import { CODE_TEXT, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  FACT_KEYS,
  FACT_LABELS,
  FACT_WINDOW_DAYS,
  VENUE_STATUS_LABELS,
  factStatesOfVenue,
  isFactComplete,
} from '@/lib/adminVenueList';
import { recruitmentGateHint } from '@/lib/adminRecruitments';
import { contactPhoneManageLine } from '@/lib/contactPhoneAdmin';
import type { DeletableFactType } from '@/lib/adminDeleteFact';
import type { SetVenueStatusRequest } from '@/lib/adminVenueEdit';
import { isEstimatedLocation, type VenueLocationInfo } from '@/lib/adminVenueLocation';
import { taipeiToday } from '@/lib/datetime';
import type { VenueDetail } from '@/types/domain';

import { FactBadges } from './FactBadges';
import { ManagedClosureCard, type ClosureCancelControl } from './ManagedClosureCard';
import { ManagedFeePlanList } from './ManagedFeePlanList';
import { ManagedRecruitmentList } from './ManagedRecruitmentList';
import { ManagedSessionList } from './ManagedSessionList';
import { VenueLocationCard, type LocationAcceptControl } from './VenueLocationCard';
import { VenueStatusCard } from './VenueStatusCard';

/** 公開狀態卡片（發佈／改回草稿）的狀態與動作，由畫面管理（確認對話框、送出、結果） */
export interface VenueStatusControl {
  busy: boolean;
  notice: string | null;
  error: string | null;
  errorAction?: ReactNode;
  onChange: (kind: 'publish' | 'unpublish', request: SetVenueStatusRequest) => void;
}

interface Props {
  venue: VenueDetail;
  now: Date;
  /** 「修改基本資料」（名稱、類型、合法性、地址、管理單位、電話、網址） */
  onEditVenue: () => void;
  /** 「修改別名與簡介」（搜尋用的其他名稱、場地頁的說明；不算重新確認） */
  onEditAbout: () => void;
  /** 「改位置」畫面 */
  onEditLocation: () => void;
  /** 「改行政區」畫面（人工指定，或改回依位置自動判定） */
  onEditDistrict: () => void;
  /** 「位置沒錯」（位置要確認時）的狀態與動作，由畫面管理（估計的位置先跳確認對話框） */
  location: LocationAcceptControl;
  /** 定位方式與誤差（只有位置要確認的場地才讀；還沒讀到、讀不到是 undefined 或 null） */
  locationInfo: VenueLocationInfo | null | undefined;
  onAddSession: () => void;
  /** 「修改／結束這個時段」（從某天起改、更正或結束營業） */
  onEditSession: (sessionId: string) => void;
  /** 「新增休市」（春節、颱風、整修、節慶） */
  onAddClosure: () => void;
  /** 每段還沒結束的休市「取消這段休市」的狀態與動作，由畫面管理（確認對話框、送出、結果） */
  closures: ClosureCancelControl;
  onAddFee: () => void;
  /** 「修改這個方案」（改價或更正） */
  onEditFee: (planId: string) => void;
  onAddRecruitment: () => void;
  onUpdateRecruitment: (recruitmentId: string) => void;
  /** 每一筆時段、方案、招商的「刪除（建錯了）」（建到別的場地、重複建立；已結束的也可以刪） */
  onDeleteFact: (type: DeletableFactType, id: string) => void;
  /** 「確認資料仍正確」（勾選內容沒變的資料，確認日期改成今天） */
  onConfirm: () => void;
  onOpenPublic: () => void;
  /** 「下架」畫面（暫停營業、已歇業、恢復營業、刪除建錯的場地） */
  onTakedown: () => void;
  status: VenueStatusControl;
}

export function VenueManageView({
  venue,
  now,
  onEditVenue,
  onEditAbout,
  onEditLocation,
  onEditDistrict,
  location,
  locationInfo,
  onAddSession,
  onEditSession,
  onAddClosure,
  closures,
  onAddFee,
  onEditFee,
  onAddRecruitment,
  onUpdateRecruitment,
  onDeleteFact,
  onConfirm,
  onOpenPublic,
  onTakedown,
  status,
}: Props) {
  const { colors } = useAppTheme();
  const states = factStatesOfVenue(venue, now);
  const recruitmentHint = recruitmentGateHint(states.recruitment);
  const missing = FACT_KEYS.filter((k) => states[k] !== 'ok').map((k) => FACT_LABELS[k]);
  const phone = contactPhoneManageLine(venue.contactPhone);
  const meta = [venue.districtName, VENUE_STATUS_LABELS[venue.status], venue.shortId ? `代碼 ${venue.shortId}` : null]
    .filter(Boolean)
    .join('・');

  return (
    <View style={styles.box}>
      <View style={styles.head}>
        <AppText variant="title" accessibilityRole="header">
          {venue.name}
        </AppText>
        <AppText variant="body" color="textSecondary" style={CODE_TEXT}>
          {meta}
        </AppText>
        {venue.address ? <AppText variant="body">{venue.address}</AppText> : null}
        {venue.managerOrg ? (
          <AppText variant="caption" color="textSecondary">
            管理或主辦：{venue.managerOrg}
          </AppText>
        ) : null}
        {phone ? (
          <AppText variant="caption" color={phone.warn ? 'warningText' : 'textSecondary'} selectable>
            {phone.text}
          </AppText>
        ) : null}
        {/* 未查證的標籤本身就是「合法性未查證」，不再加「合法性：」前綴；匯入時就公開的未查證場地不寫「不能發佈」 */}
        <AppText variant="caption" color={venue.legalBasis === 'unknown' ? 'warningText' : 'textSecondary'}>
          {venue.legalBasis !== 'unknown'
            ? `合法性：${LEGAL_BASIS[venue.legalBasis].label}`
            : venue.status === 'draft'
              ? `${LEGAL_BASIS.unknown.label}（查證前不能發佈）`
              : LEGAL_BASIS.unknown.label}
        </AppText>
        {/* 網址是使用者輸入的內容：管理頁只當文字顯示（公開場地頁才做成按鈕） */}
        {venue.websiteUrl ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={2} selectable>
            官方網站：{venue.websiteUrl}
          </AppText>
        ) : null}
        {venue.socialUrl ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={2} selectable>
            社群專頁：{venue.socialUrl}
          </AppText>
        ) : null}
      </View>
      <Button
        label="修改基本資料"
        icon={Pencil}
        variant="outline"
        accessibilityHint="改名稱、類型、合法性、地址、管理單位、電話或網址"
        onPress={onEditVenue}
      />

      <Card>
        <View style={styles.box}>
          <SectionHeader title="別名與簡介" subtitle="改這裡不算重新確認" />
          {/* 別名、簡介是使用者輸入的內容：只當文字顯示 */}
          <AppText variant="body" color={venue.aliases.length > 0 ? 'text' : 'textSecondary'}>
            {venue.aliases.length > 0 ? `別名：${venue.aliases.join('、')}` : '還沒有別名：攤販要打場地名稱才搜尋得到。'}
          </AppText>
          <AppText variant="body" color={venue.description ? 'text' : 'textSecondary'} numberOfLines={3}>
            {venue.description ?? '還沒有簡介。'}
          </AppText>
          <Button
            label="修改別名與簡介"
            icon={Pencil}
            variant="outline"
            accessibilityHint="別名是攤販搜尋用的其他名稱，簡介顯示在場地頁標題下方"
            onPress={onEditAbout}
          />
        </View>
      </Card>

      <VenueLocationCard
        venue={venue}
        info={locationInfo}
        accept={location}
        onEditLocation={onEditLocation}
        onEditDistrict={onEditDistrict}
      />

      <Card>
        <View style={styles.box}>
          <SectionHeader title="資料完整度" subtitle={`三項都在 ${FACT_WINDOW_DAYS} 天內確認過，才算進上線門檻`} />
          <FactBadges states={states} />
          <View style={styles.row}>
            {isFactComplete(states) ? (
              <CircleCheck size={20} color={colors.legal} />
            ) : (
              <CircleAlert size={20} color={colors.warningText} />
            )}
            <AppText variant="body" style={styles.flex} color={isFactComplete(states) ? 'legal' : 'warningText'}>
              {isFactComplete(states) ? '三項都完整。' : `還要補：${missing.join('、')}`}
            </AppText>
          </View>
          <Button
            label="確認資料仍正確"
            icon={ListChecks}
            variant="secondary"
            accessibilityHint="勾選電話、現場或公告確認過、內容沒變的資料，確認日期改成今天"
            onPress={onConfirm}
          />
          <AppText variant="caption" color="textSecondary">
            問過管理單位、內容都沒變，就用這個；內容有變請改那一筆。
          </AppText>
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="營業時段" subtitle={`${venue.sessions.length} 個`} />
          <ManagedSessionList
            sessions={venue.sessions}
            now={now}
            onEdit={onEditSession}
            onDelete={(sid) => onDeleteFact('venue_session', sid)}
          />
          <Button label="新增營業時段" icon={CirclePlus} onPress={onAddSession} />
          <AppText variant="caption" color="textSecondary">
            時間改了、填錯了或不開了，按那個時段的「修改／結束這個時段」；另一個時段（例：同一個地方傍晚也有開）才用「新增營業時段」；建到別的場地或重複建立，才按「刪除（建錯了）」。
          </AppText>
        </View>
      </Card>

      <ManagedClosureCard closures={venue.closures} today={taipeiToday(now)} control={closures} onAdd={onAddClosure} />

      <Card>
        <View style={styles.box}>
          <SectionHeader title="攤位費" subtitle={`${venue.feePlans.length} 個方案`} />
          <ManagedFeePlanList
            plans={venue.feePlans}
            now={now}
            onEdit={onEditFee}
            onDelete={(pid) => onDeleteFact('stall_fee', pid)}
          />
          <Button label="新增攤位費" icon={CirclePlus} onPress={onAddFee} />
          <AppText variant="caption" color="textSecondary">
            價錢改了或原本填錯了，按那個方案的「修改這個方案」；另一種攤位才用「新增攤位費」；建到別的場地或重複建立，才按「刪除（建錯了）」。
          </AppText>
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="招商" subtitle={venue.recruitments.length > 0 ? `${venue.recruitments.length} 筆` : '還沒有資料'} />
          <ManagedRecruitmentList
            recruitments={venue.recruitments}
            now={now}
            onUpdate={onUpdateRecruitment}
            onDelete={(rid) => onDeleteFact('recruitment', rid)}
          />
          {recruitmentHint ? (
            <AppText variant="caption" color="warningText">
              {recruitmentHint}
            </AppText>
          ) : null}
          <Button label="新增招商資訊" icon={CirclePlus} onPress={onAddRecruitment} />
        </View>
      </Card>

      <VenueStatusCard
        venue={venue}
        locationEstimated={isEstimatedLocation(venue.needsReview, locationInfo?.method)}
        busy={status.busy}
        notice={status.notice}
        error={status.error}
        errorAction={status.errorAction}
        onChangeStatus={status.onChange}
        onOpenPublic={onOpenPublic}
        onTakedown={onTakedown}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  head: { gap: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
