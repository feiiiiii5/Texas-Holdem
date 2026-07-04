/* ============================================================
 * i18n.js — Bilingual UI strings (English / 简体中文)
 *
 * Pure module — no DOM, no game logic. Controller calls:
 *   I18n.t('topbar.deal')                    → "Deal" / "发牌"
 *   I18n.setLang('zh-CN'); I18n.apply(document);
 *
 * Static text uses [data-i18n="key"] attributes; apply() walks
 * them and sets textContent. Dynamic strings go through t().
 * ============================================================ */

(function (global) {
  'use strict';

  const STORAGE_KEY = 'txhm_lang';
  const SUPPORTED = ['en', 'zh-CN'];

  const dict = {
    'en': {
      _name: 'English',
      // Topbar
      'topbar.settings': 'Settings',
      'topbar.hand': 'Hand',
      'topbar.blinds': 'Blinds',
      'topbar.difficulty': 'Difficulty',
      'topbar.hud': 'HUD',
      'topbar.log': 'Log',
      'topbar.history': 'History',
      'topbar.stats': 'Stats',
      'topbar.deal': 'Deal',
      'topbar.title': 'Texas Hold\'em',
      'topbar.subtitle': 'Solo Trainer · EV-loss graded',
      // Table
      'table.opponents': 'Opponents',
      'table.community': 'Community cards',
      'table.pot': 'Pot',
      'table.phase.idle': 'Press Deal to start',
      'table.phase.deal': 'Dealing…',
      'table.phase.preflop': 'Pre-flop',
      'table.phase.flop': 'Flop',
      'table.phase.turn': 'Turn',
      'table.phase.river': 'River',
      'table.phase.showdown': 'Showdown',
      'table.phase.cleanup': 'Hand complete',
      'table.phase.gameover': 'Game over',
      'table.thinking': 'AI thinking',
      'table.your_seat': 'Your seat',
      'table.your_turn': 'Your turn',
      'table.you': 'You',
      // Status strip
      'status.difficulty': 'Difficulty',
      'status.accuracy': 'Decision Accuracy',
      // Action bar
      'action.fold': 'Fold',
      'action.check': 'Check',
      'action.call': 'Call',
      'action.raise': 'Raise',
      'action.allin': 'All In',
      'action.raise_to': 'Raise to',
      'action.pot_odds': 'Pot odds',
      'action.preset.third': '⅓ Pot',
      'action.preset.half': '½ Pot',
      'action.preset.pot': 'Pot',
      'action.preset.pot125': '1.25× Pot',
      // Context hints
      'hint.strong_value': 'Strong — consider betting for value.',
      'hint.weak_check': 'Weak — check and see a free card.',
      'hint.equity_good': 'Equity > pot odds — calling is profitable.',
      'hint.equity_bad': 'Equity < pot odds — folding is correct unless implied odds help.',
      'hint.equity_prefix': 'Equity ≈ {pct}%',
      'hint.chen_score': 'Chen score: {score}',
      // Drawers
      'drawer.decision_log': 'Decision Log',
      'drawer.hand_history': 'Hand History',
      'drawer.log_empty': 'No decisions graded yet. Play a hand to start your EV-loss log.',
      'drawer.history_empty': 'No hands played yet.',
      // Replayer
      'replayer.title': 'Hand Replayer',
      'replayer.title_with_hand': 'Hand #{n} Replayer',
      'replayer.prev': '◀ Prev',
      'replayer.next': 'Next ▶',
      'replayer.step': 'Step {cur} / {total} · {street}',
      'replayer.deal_cards': 'Deal: {n} cards',
      'replayer.deal_board': 'Deal: board',
      'replayer.fold': '{name} folds',
      'replayer.check': '{name} checks',
      'replayer.call': '{name} calls {amt}',
      'replayer.raise': '{name} raises to {amt}',
      'replayer.allin': '{name} is all-in for {amt}',
      'replayer.showdown': 'Showdown: {names} wins {amt}',
      'replayer.pot': 'Pot: {amt}',
      'replayer.evdelta': 'Hero {action} · EV-loss {bb} bb · best {best}',
      // Dashboard
      'dash.title': 'Session Dashboard',
      'dash.close': 'Close',
      'dash.evloss_trend': 'EV-loss Trend (bb/100, per 10-hand bucket)',
      'dash.by_street': 'EV-loss by Street',
      'dash.hero_stats': 'Hero Stats',
      'dash.difficulty': 'Difficulty',
      'dash.current': 'current',
      'dash.top_losses': 'Top 5 Highest EV-loss Decisions',
      'dash.no_decisions': 'No decisions logged yet.',
      'dash.range_deviations': 'Preflop Range Deviations',
      'dash.no_deviations': 'No significant deviations (≥{pp}pp) detected.',
      'dash.last_max': 'last: {last} {unit} · max: {max}',
      'dash.no_data': 'No data yet',
      'dash.vpip': 'VPIP',
      'dash.pfr': 'PFR',
      'dash.threebet': '3-Bet',
      'dash.hands': 'Hands',
      // Settings modal
      'settings.title': 'Settings',
      'settings.ai_opponents': 'AI opponents (1-4)',
      'settings.archetype': 'Per-seat archetype',
      'settings.seat': 'Seat {n}',
      'settings.starting_chips': 'Starting chips',
      'settings.starting_blinds': 'Starting blinds',
      'settings.motion': 'Motion',
      'settings.motion.off': 'Off',
      'settings.motion.reduced': 'Reduced',
      'settings.motion.full': 'Full',
      'settings.audio_action': 'Audio — Action (cards, chips, buttons)',
      'settings.audio_state': 'Audio — State (win, round-end, difficulty)',
      'settings.audio_ambient': 'Audio — Ambient (table hum, off by default)',
      'settings.show_cards': 'Reveal AI cards at showdown',
      'settings.on': 'On',
      'settings.off': 'Off',
      'settings.language': 'Language',
      'settings.apply': 'Apply & New Game',
      'settings.cancel': 'Cancel',
      'settings.random': 'random',
      // Resume modal
      'resume.title': 'Welcome Back',
      'resume.text': 'A saved session was found. Resume or start fresh?',
      'resume.resume': 'Resume',
      'resume.fresh': 'New Game',
      // Game over modal
      'gameover.win': 'You Win!',
      'gameover.lose': 'Game Over',
      'gameover.play_again': 'Play Again',
      'gameover.hands_played': 'Hands played: {n}',
      'gameover.final_difficulty': 'Final difficulty: {pct}%',
      'gameover.decisions_logged': 'Decisions logged: {n}',
      'gameover.rank': 'Rank',
      'gameover.busted_order': 'Busted order',
      'gameover.winner': 'Winner',
      'gameover.you_busted': 'You busted out at #{n}',
      'gameover.busted_at': 'out @ hand {n}',
      'gameover.chips_unit': '{n} chips',
      // Confirm all-in modal
      'confirm.title': 'Confirm All-In',
      'confirm.committing': 'You\'re committing {what}.',
      'confirm.entire_stack': 'your entire stack',
      'confirm.pct_stack': '{pct}% of your stack',
      'confirm.chips': '{n} chips',
      'confirm.confirm': 'Confirm All-In',
      'confirm.cancel': 'Cancel',
      // Toasts
      'toast.new_game': 'New game started',
      'toast.hand_in_progress': 'Hand in progress',
      'toast.game_over': 'Game is over — start a new game',
      'toast.cannot': 'Cannot do that: {err}',
      'toast.hero_busted': 'You\'re busted! Watching the rest of the tournament.',
      'toast.hand_won': 'You won {n} chips',
      // Showdown banner
      'banner.you_won': 'You won {n} chips',
      // Archetype names
      'archetype.rock': 'Rock',
      'archetype.tag': 'TAG',
      'archetype.lag': 'LAG',
      'archetype.fish': 'Fish',
      'archetype.maniac': 'Maniac',
      'archetype.ai_n': 'AI {n}',
      // HUD / stats labels
      'hud.vpip': 'VPIP',
      'hud.pfr': 'PFR',
      // Game over rankings
      'rank.1st': '1st',
      'rank.2nd': '2nd',
      'rank.3rd': '3rd',
      'rank.4th': '4th',
      'rank.5th': '5th',
      'rank.6th': '6th'
    },

    'zh-CN': {
      _name: '简体中文',
      // 顶部栏
      'topbar.settings': '设置',
      'topbar.hand': '手数',
      'topbar.blinds': '盲注',
      'topbar.difficulty': '难度',
      'topbar.hud': '面板',
      'topbar.log': '日志',
      'topbar.history': '历史',
      'topbar.stats': '统计',
      'topbar.deal': '发牌',
      'topbar.title': '德州扑克',
      'topbar.subtitle': '单人训练 · EV 损失评分',
      // 牌桌
      'table.opponents': '对手',
      'table.community': '公共牌',
      'table.pot': '底池',
      'table.phase.idle': '点击"发牌"开始',
      'table.phase.deal': '发牌中…',
      'table.phase.preflop': '翻牌前',
      'table.phase.flop': '翻牌',
      'table.phase.turn': '转牌',
      'table.phase.river': '河牌',
      'table.phase.showdown': '摊牌',
      'table.phase.cleanup': '本手结束',
      'table.phase.gameover': '游戏结束',
      'table.thinking': 'AI 思考中',
      'table.your_seat': '你的座位',
      'table.your_turn': '轮到你',
      'table.you': '你',
      // 状态条
      'status.difficulty': '难度',
      'status.accuracy': '决策准确率',
      // 操作栏
      'action.fold': '弃牌',
      'action.check': '过牌',
      'action.call': '跟注',
      'action.raise': '加注',
      'action.allin': '全押',
      'action.raise_to': '加注至',
      'action.pot_odds': '底池赔率',
      'action.preset.third': '⅓ 底池',
      'action.preset.half': '½ 底池',
      'action.preset.pot': '底池',
      'action.preset.pot125': '1.25× 底池',
      // 上下文提示
      'hint.strong_value': '牌力强 — 可考虑价值下注。',
      'hint.weak_check': '牌力弱 — 过牌看一张免费牌。',
      'hint.equity_good': '胜率 > 底池赔率 — 跟注有利可图。',
      'hint.equity_bad': '胜率 < 底池赔率 — 应弃牌（除非隐含赔率足够）。',
      'hint.equity_prefix': '胜率 ≈ {pct}%',
      'hint.chen_score': 'Chen 评分：{score}',
      // 抽屉
      'drawer.decision_log': '决策日志',
      'drawer.hand_history': '手牌历史',
      'drawer.log_empty': '暂无评分记录。开始一手牌以记录你的 EV 损失。',
      'drawer.history_empty': '暂无历史手牌。',
      // 复盘器
      'replayer.title': '手牌复盘',
      'replayer.title_with_hand': '第 {n} 手 复盘',
      'replayer.prev': '◀ 上一步',
      'replayer.next': '下一步 ▶',
      'replayer.step': '第 {cur} / {total} 步 · {street}',
      'replayer.deal_cards': '发牌：{n} 张',
      'replayer.deal_board': '发牌：公共牌',
      'replayer.fold': '{name} 弃牌',
      'replayer.check': '{name} 过牌',
      'replayer.call': '{name} 跟注 {amt}',
      'replayer.raise': '{name} 加注至 {amt}',
      'replayer.allin': '{name} 全押 {amt}',
      'replayer.showdown': '摊牌：{names} 赢得 {amt}',
      'replayer.pot': '底池：{amt}',
      'replayer.evdelta': '玩家 {action} · EV 损失 {bb} bb · 最佳 {best}',
      // 仪表盘
      'dash.title': '会话仪表盘',
      'dash.close': '关闭',
      'dash.evloss_trend': 'EV 损失趋势（bb/100，每 10 手一档）',
      'dash.by_street': '各街 EV 损失',
      'dash.hero_stats': '玩家统计',
      'dash.difficulty': '难度',
      'dash.current': '当前',
      'dash.top_losses': 'EV 损失最高的 5 个决策',
      'dash.no_decisions': '暂无决策记录。',
      'dash.range_deviations': '翻牌前范围偏差',
      'dash.no_deviations': '未检测到显著偏差（≥{pp}pp）。',
      'dash.last_max': '最近：{last} {unit} · 最高：{max}',
      'dash.no_data': '暂无数据',
      'dash.vpip': 'VPIP',
      'dash.pfr': 'PFR',
      'dash.threebet': '3-Bet',
      'dash.hands': '手数',
      // 设置弹窗
      'settings.title': '设置',
      'settings.ai_opponents': 'AI 对手数（1-4）',
      'settings.archetype': '各座位对手类型',
      'settings.seat': '座位 {n}',
      'settings.starting_chips': '初始筹码',
      'settings.starting_blinds': '初始盲注',
      'settings.motion': '动画',
      'settings.motion.off': '关闭',
      'settings.motion.reduced': '精简',
      'settings.motion.full': '完整',
      'settings.audio_action': '音效 — 操作（发牌、筹码、按钮）',
      'settings.audio_state': '音效 — 状态（获胜、回合结束、难度）',
      'settings.audio_ambient': '音效 — 环境（牌桌嗡声，默认关闭）',
      'settings.show_cards': '摊牌时显示 AI 手牌',
      'settings.on': '开',
      'settings.off': '关',
      'settings.language': '语言',
      'settings.apply': '应用并新开一局',
      'settings.cancel': '取消',
      'settings.random': '随机',
      // 恢复弹窗
      'resume.title': '欢迎回来',
      'resume.text': '已找到存档。继续还是重新开始？',
      'resume.resume': '继续',
      'resume.fresh': '新游戏',
      // 游戏结束弹窗
      'gameover.win': '你赢了！',
      'gameover.lose': '游戏结束',
      'gameover.play_again': '再来一局',
      'gameover.hands_played': '已玩手数：{n}',
      'gameover.final_difficulty': '最终难度：{pct}%',
      'gameover.decisions_logged': '已记录决策：{n}',
      'gameover.rank': '名次',
      'gameover.busted_order': '出局顺序',
      'gameover.winner': '冠军',
      'gameover.you_busted': '你于第 {n} 名出局',
      'gameover.busted_at': '于第 {n} 手出局',
      'gameover.chips_unit': '{n} 筹码',
      // 全押确认弹窗
      'confirm.title': '确认全押',
      'confirm.committing': '你即将投入 {what}。',
      'confirm.entire_stack': '全部筹码',
      'confirm.pct_stack': '{pct}% 的筹码',
      'confirm.chips': '{n} 筹码',
      'confirm.confirm': '确认全押',
      'confirm.cancel': '取消',
      // 提示
      'toast.new_game': '新游戏已开始',
      'toast.hand_in_progress': '本手未结束',
      'toast.game_over': '游戏已结束 — 请开始新游戏',
      'toast.cannot': '无法执行：{err}',
      'toast.hero_busted': '你已出局！观看剩余比赛。',
      'toast.hand_won': '你赢了 {n} 筹码',
      // 摊牌横幅
      'banner.you_won': '你赢了 {n} 筹码',
      // AI 类型
      'archetype.rock': '保守型',
      'archetype.tag': '紧凶型',
      'archetype.lag': '松凶型',
      'archetype.fish': '鱼型',
      'archetype.maniac': '疯子型',
      'archetype.ai_n': 'AI {n}',
      // HUD/统计标签
      'hud.vpip': 'VPIP',
      'hud.pfr': 'PFR',
      // 名次
      'rank.1st': '第 1',
      'rank.2nd': '第 2',
      'rank.3rd': '第 3',
      'rank.4th': '第 4',
      'rank.5th': '第 5',
      'rank.6th': '第 6'
    }
  };

  let currentLang = (function () {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && SUPPORTED.includes(saved)) return saved;
    } catch (_) {}
    // Auto-detect from navigator
    const nav = (navigator.language || 'en').toLowerCase();
    if (nav.startsWith('zh')) return 'zh-CN';
    return 'en';
  })();

  function t(key, params) {
    const lang = dict[currentLang] ? currentLang : 'en';
    let s = dict[lang][key];
    if (s === undefined) s = dict['en'][key];
    if (s === undefined) return key;
    if (params) {
      for (const k in params) {
        s = s.split('{' + k + '}').join(params[k]);
      }
    }
    return s;
  }

  function getLang() { return currentLang; }

  function setLang(lang) {
    if (!SUPPORTED.includes(lang)) return false;
    currentLang = lang;
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (_) {}
    return true;
  }

  function supported() { return SUPPORTED.slice(); }
  function langName(code) { return (dict[code] || {})._name || code; }

  // Walk [data-i18n] elements and set textContent. Optional root scope.
  function apply(root) {
    const r = root || document;
    const nodes = r.querySelectorAll('[data-i18n]');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const key = el.getAttribute('data-i18n');
      const params = {};
      // Read params from data-i18n-params JSON attribute (optional)
      const rawParams = el.getAttribute('data-i18n-params');
      if (rawParams) {
        try { Object.assign(params, JSON.parse(rawParams)); } catch (_) {}
      }
      el.textContent = t(key, params);
    }
    // Apply aria-label / title attributes
    const titled = r.querySelectorAll('[data-i18n-title]');
    for (let i = 0; i < titled.length; i++) {
      const el = titled[i];
      el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
    }
    const labeled = r.querySelectorAll('[data-i18n-aria]');
    for (let i = 0; i < labeled.length; i++) {
      const el = labeled[i];
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    }
    // Update <html lang>
    document.documentElement.lang = currentLang === 'zh-CN' ? 'zh-CN' : 'en';
  }

  global.TexasHoldemI18n = {
    t: t,
    getLang: getLang,
    setLang: setLang,
    supported: supported,
    langName: langName,
    apply: apply
  };
})(window);
