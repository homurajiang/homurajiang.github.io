(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', async () => {
    const Core = window.TournamentCore;
    const Share = window.BadmintonShare;
    const keyPrefix = Share.TOURNAMENT_KEY_PREFIX;
    const DRAFT_KEY = 'badminton_tournament_draft';
    const OWNER_KEY = 'badminton_tournament_owned_ids';
    const MAX_ENTRIES = 32;
    const MAX_GROUPS = 8;
    const DEFAULT_CONFIG = {
      format: 'doubles',
      entryCount: 16,
      groupCount: 4,
      qualifiersPerGroup: 2,
      candidateCount: 500,
      handicap: {
        enabled: true,
        pointsPerFemale: 4,
        maxPoints: 8,
      },
    };

    const elements = {
      name: document.getElementById('tournament-name'),
      entryCount: document.getElementById('entry-count'),
      groupCount: document.getElementById('group-count'),
      qualifierCount: document.getElementById('qualifier-count'),
      candidateCount: document.getElementById('candidate-count'),
      handicapEnabled: document.getElementById('handicap-enabled'),
      handicapPerFemale: document.getElementById('handicap-per-female'),
      handicapMax: document.getElementById('handicap-max'),
      handicapPreview: document.getElementById('handicap-preview'),
      formatButtons: Array.from(document.querySelectorAll('.format-option')),
      teamsTable: document.getElementById('teams-table'),
      configSummary: document.getElementById('config-summary'),
      rulesContent: document.getElementById('rules-content'),
      rosterDescription: document.getElementById('roster-description'),
      resultPanel: document.getElementById('result-panel'),
      errorBox: document.getElementById('error-box'),
      rosterCount: document.getElementById('roster-count'),
      generateBtn: document.getElementById('generate-btn'),
      regenerateBtn: document.getElementById('regenerate-btn'),
      clearBtn: document.getElementById('clear-btn'),
      saveBtn: document.getElementById('save-btn'),
      exportImageBtn: document.getElementById('export-image-btn'),
      copyLinkBtn: document.getElementById('copy-link-btn'),
    };

    const state = {
      shareId: null,
      config: {
        ...DEFAULT_CONFIG,
        handicap: { ...DEFAULT_CONFIG.handicap },
      },
      entries: createDefaultEntries(DEFAULT_CONFIG.entryCount, DEFAULT_CONFIG.format),
      rosterDrafts: { singles: null, doubles: null },
      groups: null,
      metrics: null,
      generatedAt: null,
      groupMatches: {},
      rankingLocks: {},
      knockout: null,
      knockoutProvisional: false,
      bracketPlacement: null,
      bracketEditMode: false,
      bracketEditDraft: null,
      bracketEditDirty: false,
      bracketDragSlot: null,
      bracketSelectedSlot: null,
      groupEditDraft: null,
      groupDragItem: null,
      groupSelectedItem: null,
      latestRemoteUpdatedAt: null,
      canEditTournament: true,
      openGroups: new Set(['A']),
    };

    function clampInt(value, fallback, min, max) {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) return fallback;
      return Math.min(max, Math.max(min, Math.round(parsed)));
    }

    function escapeHtml(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      }[char]));
    }

    function showToast(message, type) {
      const container = document.getElementById('toast-container');
      const toast = document.createElement('div');
      toast.className = `toast ${type || 'info'}`;
      toast.textContent = message;
      container.appendChild(toast);
      const remove = () => {
        toast.classList.add('removing');
        toast.addEventListener('animationend', () => toast.remove(), { once: true });
      };
      toast.addEventListener('click', remove);
      window.setTimeout(() => {
        if (toast.parentElement) remove();
      }, 3200);
    }

    function showError(messages) {
      if (!messages || !messages.length) {
        elements.errorBox.hidden = true;
        elements.errorBox.textContent = '';
        return;
      }
      elements.errorBox.hidden = false;
      elements.errorBox.innerHTML = messages.slice(0, 8).map(escapeHtml).join('<br>')
        + (messages.length > 8 ? '<br>...' : '');
    }

    function formatUnit(format) {
      return format === 'singles' ? '人' : '队';
    }

    function formatLabel(format) {
      return format === 'singles' ? '单打' : '双打';
    }

    function playerCount(format) {
      return format === 'singles' ? 1 : 2;
    }

    function blankPlayer() {
      return { name: '', level: '', gender: 'M' };
    }

    function normalizePlayer(player) {
      const source = player || {};
      return {
        name: source.name || '',
        level: source.level === 0 ? 0 : (source.level ?? ''),
        gender: source.gender === 'F' ? 'F' : 'M',
      };
    }

    function createDefaultEntries(count, format, sourceEntries) {
      const countPlayers = playerCount(format);
      return Array.from({ length: count }, (_, index) => {
        const source = sourceEntries && sourceEntries[index];
        const sourcePlayers = source && Array.isArray(source.players) ? source.players : [];
        const players = Array.from({ length: countPlayers }, (_, playerIndex) => {
          if (sourcePlayers[playerIndex]) return normalizePlayer(sourcePlayers[playerIndex]);
          if (playerIndex === 0 && sourcePlayers[0]) return normalizePlayer(sourcePlayers[0]);
          return blankPlayer();
        });
        return {
          id: (source && source.id) || `entry-${index + 1}`,
          displayName: source && source.displayName ? source.displayName : `参赛项 ${index + 1}`,
          players,
          totalLevel: players.reduce((sum, player) => sum + (Number(player.level) || 0), 0),
          femaleCount: players.filter(player => player.gender === 'F').length,
        };
      });
    }

    function readRoster(validate) {
      const entries = [];
      const errors = [];
      const seenNames = new Set();
      const currentFormat = state.config.format;
      const countPlayers = playerCount(currentFormat);
      const rows = Array.from(elements.teamsTable.querySelectorAll('.entry-row'));

      rows.forEach((row, entryIndex) => {
        const players = [];
        for (let playerIndex = 0; playerIndex < countPlayers; playerIndex++) {
          const nameInput = row.querySelector(`[data-player="${playerIndex}"][data-field="name"]`);
          const levelInput = row.querySelector(`[data-player="${playerIndex}"][data-field="level"]`);
          const genderInput = row.querySelector(`[data-player="${playerIndex}"][data-field="gender"]:checked`);
          const name = (nameInput ? nameInput.value : '').trim();
          const levelRaw = levelInput ? levelInput.value : '';
          const level = Number(levelRaw);
          if (validate && !name) {
            errors.push(`第 ${entryIndex + 1} 个${currentFormat === 'singles' ? '参赛选手' : '双打组合'}的队员 ${playerIndex + 1} 未填写姓名`);
          }
          if (validate && (levelRaw === '' || !Number.isFinite(level) || level < 0)) {
            errors.push(`第 ${entryIndex + 1} 个${currentFormat === 'singles' ? '参赛选手' : '双打组合'}的队员 ${playerIndex + 1} 等级无效`);
          }
          const normalizedName = name.toLowerCase();
          if (name && seenNames.has(normalizedName)) errors.push(`参赛人员姓名重复：${name}`);
          if (name) seenNames.add(normalizedName);
          players.push({
            name,
            level: Number.isFinite(level) ? level : 0,
            gender: genderInput ? genderInput.value : 'M',
          });
        }
        entries.push({
          id: row.dataset.entryId || `entry-${entryIndex + 1}`,
          displayName: players.map(player => player.name).filter(Boolean).join(' / ') || `参赛项 ${entryIndex + 1}`,
          players,
          totalLevel: players.reduce((sum, player) => sum + player.level, 0),
          femaleCount: players.filter(player => player.gender === 'F').length,
        });
      });

      state.entries = entries;
      return { teams: entries, errors };
    }

    function renderEntryInputs(entries) {
      const format = state.config.format;
      const countPlayers = playerCount(format);
      elements.teamsTable.innerHTML = entries.map((entry, entryIndex) => {
        const normalized = createDefaultEntries(1, format, [entry])[0];
        return `
          <article class="entry-row" data-entry-id="${escapeHtml(normalized.id)}">
            <header class="entry-row-head">
              <span class="entry-number">${String(entryIndex + 1).padStart(2, '0')}</span>
              <span class="entry-caption">${format === 'singles' ? '选手' : '组合'}</span>
              <span class="entry-total">等级 <strong data-entry-total="${entryIndex}">0</strong></span>
            </header>
            <div class="player-editor-list">
              ${normalized.players.map((player, playerIndex) => {
                const prefix = `entry-${entryIndex}-player-${playerIndex}`;
                return `
                  <div class="player-editor">
                    <label class="compact-field">
                      <span>${format === 'singles' ? '姓名' : `队员 ${playerIndex + 1}`}</span>
                      <input
                        type="text"
                        data-field="name"
                        data-player="${playerIndex}"
                        value="${escapeHtml(player.name)}"
                        placeholder="${format === 'singles' ? '选手姓名' : '队员姓名'}"
                        ${state.canEditTournament ? '' : 'disabled'}
                      >
                    </label>
                    <label class="compact-field level-field">
                      <span>等级</span>
                      <input
                        type="number"
                        min="0"
                        max="20"
                        step="0.5"
                        data-field="level"
                        data-player="${playerIndex}"
                        value="${escapeHtml(player.level)}"
                        placeholder="0"
                        ${state.canEditTournament ? '' : 'disabled'}
                      >
                    </label>
                    <div class="gender-picker" aria-label="性别">
                      <input id="${prefix}-m" type="radio" name="${prefix}-gender" data-field="gender" data-player="${playerIndex}" value="M" ${player.gender !== 'F' ? 'checked' : ''} ${state.canEditTournament ? '' : 'disabled'}>
                      <label for="${prefix}-m">男</label>
                      <input id="${prefix}-f" type="radio" name="${prefix}-gender" data-field="gender" data-player="${playerIndex}" value="F" ${player.gender === 'F' ? 'checked' : ''} ${state.canEditTournament ? '' : 'disabled'}>
                      <label for="${prefix}-f">女</label>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </article>
        `;
      }).join('');
      state.entries = entries.slice();
      refreshEntryTotals();
    }

    function refreshEntryTotals() {
      elements.teamsTable.querySelectorAll('.entry-row').forEach((row, entryIndex) => {
        const total = Array.from(row.querySelectorAll('input[data-field="level"]'))
          .reduce((sum, input) => sum + (Number(input.value) || 0), 0);
        const totalElement = row.querySelector(`[data-entry-total="${entryIndex}"]`);
        if (totalElement) totalElement.textContent = String(total);
      });
    }

    function syncFormatControls() {
      elements.formatButtons.forEach(button => {
        const active = button.dataset.format === state.config.format;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
        button.disabled = !state.canEditTournament;
      });
    }

    function refreshEditControls() {
      [
        elements.name,
        elements.entryCount,
        elements.groupCount,
        elements.qualifierCount,
        elements.candidateCount,
        elements.handicapEnabled,
        elements.handicapPerFemale,
        elements.handicapMax,
        elements.generateBtn,
        elements.regenerateBtn,
        elements.clearBtn,
      ].forEach(element => {
        if (element) element.disabled = !state.canEditTournament;
      });
      elements.teamsTable.querySelectorAll('input').forEach(input => {
        input.disabled = !state.canEditTournament;
      });
      syncFormatControls();
      elements.saveBtn.disabled = !state.groups;
      elements.exportImageBtn.disabled = !state.groups;
      elements.saveBtn.textContent = state.shareId && !state.canEditTournament
        ? '另存为云端并复制链接'
        : '保存到云端并复制链接';
    }

    function groupSizesSummary(entryCount, groupCount) {
      const base = Math.floor(entryCount / groupCount);
      const remainder = entryCount % groupCount;
      if (!remainder) return `每组 ${base} ${formatUnit(state.config.format)}`;
      return `${groupCount - remainder} 组 ${base} ${formatUnit(state.config.format)} · ${remainder} 组 ${base + 1} ${formatUnit(state.config.format)}`;
    }

    function updateConfigSummary() {
      const entryCount = clampInt(elements.entryCount.value, state.config.entryCount, 4, MAX_ENTRIES);
      const groupCount = clampInt(elements.groupCount.value, state.config.groupCount, 2, MAX_GROUPS);
      const qualifiers = clampInt(elements.qualifierCount.value, state.config.qualifiersPerGroup, 1, 8);
      const totalQualifiers = groupCount * qualifiers;
      const handicap = state.config.handicap || DEFAULT_CONFIG.handicap;
      if (elements.rosterCount) {
        elements.rosterCount.textContent = `${entryCount} 项`;
      }
      if (elements.rosterDescription) {
        elements.rosterDescription.textContent = state.config.format === 'singles'
          ? '每位选手独立成项；切换模式时会分别保留单打与双打名单。'
          : '双打组合填两名队员；切换模式时会分别保留单打与双打名单。';
      }
      elements.configSummary.innerHTML = `
        <span class="summary-chip"><b>${entryCount}</b>${formatUnit(state.config.format)}</span>
        <span class="summary-chip"><b>${groupCount}</b>组</span>
        <span class="summary-chip">${groupSizesSummary(entryCount, groupCount)}</span>
        <span class="summary-chip"><b>${totalQualifiers}</b>个晋级签位</span>
        <span class="summary-chip">${handicap.enabled ? `让分 ${handicap.pointsPerFemale} 分/人` : '不让分'}</span>
      `;
      renderHandicapConfig();
      renderRules(entryCount, groupCount, qualifiers);
    }

    function renderHandicapConfig() {
      const handicap = state.config.handicap || DEFAULT_CONFIG.handicap;
      if (elements.handicapEnabled) elements.handicapEnabled.checked = handicap.enabled;
      if (elements.handicapPerFemale) elements.handicapPerFemale.value = String(handicap.pointsPerFemale);
      if (elements.handicapMax) elements.handicapMax.value = String(handicap.maxPoints);
      if (elements.handicapPerFemale) {
        elements.handicapPerFemale.disabled = !handicap.enabled || !state.canEditTournament;
      }
      if (elements.handicapMax) {
        elements.handicapMax.disabled = !handicap.enabled || !state.canEditTournament;
      }
      if (elements.handicapPreview) {
        elements.handicapPreview.textContent = handicap.enabled
          ? `女选手人数每多 1 名，开局获得 ${handicap.pointsPerFemale} 分；单场最多 ${handicap.maxPoints} 分。`
          : '当前关闭男女让分，所有对局均从 0:0 开始。';
      }
    }

    function renderRules(entryCount, groupCount, qualifiers) {
      const format = state.config.format;
      const unit = formatUnit(format);
      const totalQualifiers = groupCount * qualifiers;
      elements.rulesContent.innerHTML = `
        <div class="rule-card">
          <span class="rule-index">01</span>
          <div>
            <h3>小组单循环</h3>
            <p>${entryCount} ${unit}分为 ${groupCount} 组，${groupSizesSummary(entryCount, groupCount)}。组内两两交手，按胜场、净胜分、总得分与相互胜负排序。</p>
          </div>
        </div>
        <div class="rule-card">
          <span class="rule-index">02</span>
          <div>
            <h3>${totalQualifiers} 个淘汰赛签位</h3>
            <p>每组前 ${qualifiers} 名晋级。生成分组时立即预排完整签位，排名确认后自动填入真实选手；人数不是 2 的幂时自动安排轮空。</p>
          </div>
        </div>
        <div class="rule-card">
          <span class="rule-index">03</span>
          <div>
            <h3>单局 21 分制</h3>
            <p>小组赛与淘汰赛前几轮单局决胜，20 平后领先 2 分，30 分封顶；决赛和季军赛采用三局两胜。</p>
          </div>
        </div>
        <div class="rule-card">
          <span class="rule-index">04</span>
          <div>
            <h3>${state.config.handicap.enabled ? '男女让分' : '男女让分已关闭'}</h3>
            <p>${state.config.handicap.enabled
              ? `女选手人数每多 1 名，开局获得 ${state.config.handicap.pointsPerFemale} 分，单场最多 ${state.config.handicap.maxPoints} 分；人数相同不让分。`
              : '当前所有对局均从 0:0 开始，不按男女选手人数调整开局比分。'}</p>
          </div>
        </div>
      `;
    }

    function clearGeneratedState() {
      state.groups = null;
      state.metrics = null;
      state.generatedAt = null;
      state.groupMatches = {};
      state.rankingLocks = {};
      state.knockout = null;
      state.knockoutProvisional = false;
      state.bracketPlacement = null;
      state.bracketEditMode = false;
      state.bracketEditDraft = null;
      state.bracketEditDirty = false;
      state.bracketDragSlot = null;
      state.bracketSelectedSlot = null;
      state.groupEditDraft = null;
      state.groupDragItem = null;
      state.groupSelectedItem = null;
      state.openGroups = new Set(['A']);
      renderResult();
    }

    function applyEntryCount() {
      const current = readRoster(false).teams;
      const nextCount = clampInt(elements.entryCount.value, current.length || state.config.entryCount, 4, MAX_ENTRIES);
      elements.entryCount.value = String(nextCount);
      const nextEntries = createDefaultEntries(nextCount, state.config.format, current);
      state.config.entryCount = nextCount;
      renderEntryInputs(nextEntries);
      updateConfigSummary();
      clearGeneratedState();
      persistDraft();
    }

    function applyFormat(nextFormat) {
      if (nextFormat === state.config.format) return;
      const current = readRoster(false).teams;
      state.rosterDrafts[state.config.format] = JSON.parse(JSON.stringify(current));
      const draft = state.rosterDrafts[nextFormat];
      state.config.format = nextFormat;
      const count = clampInt(elements.entryCount.value, current.length || state.config.entryCount, 4, MAX_ENTRIES);
      const sourceEntries = draft || createDefaultEntries(count, nextFormat, current);
      state.config.entryCount = count;
      elements.entryCount.value = String(count);
      renderEntryInputs(sourceEntries);
      syncFormatControls();
      updateConfigSummary();
      clearGeneratedState();
      persistDraft();
    }

    function applyGroupConfig() {
      const entryCount = clampInt(elements.entryCount.value, state.config.entryCount, 4, MAX_ENTRIES);
      const groupCount = clampInt(elements.groupCount.value, state.config.groupCount, 2, MAX_GROUPS);
      const maxQualifiers = Math.max(1, Math.floor(entryCount / groupCount));
      const qualifierCount = clampInt(elements.qualifierCount.value, state.config.qualifiersPerGroup, 1, maxQualifiers);
      elements.entryCount.value = String(entryCount);
      elements.groupCount.value = String(groupCount);
      elements.qualifierCount.value = String(qualifierCount);
      state.config.entryCount = entryCount;
      state.config.groupCount = groupCount;
      state.config.qualifiersPerGroup = qualifierCount;
      updateConfigSummary();
      clearGeneratedState();
      persistDraft();
    }

    function applyHandicapConfig() {
      state.config.handicap = {
        enabled: !!elements.handicapEnabled.checked,
        pointsPerFemale: clampInt(elements.handicapPerFemale.value, 4, 0, 10),
        maxPoints: clampInt(elements.handicapMax.value, 8, 0, 20),
      };
      updateConfigSummary();
      if (state.groups) renderResult();
      persistDraft();
    }

    function validateConfiguration(teams) {
      const errors = [];
      const groupCount = clampInt(elements.groupCount.value, state.config.groupCount, 2, MAX_GROUPS);
      const qualifierCount = clampInt(elements.qualifierCount.value, state.config.qualifiersPerGroup, 1, 8);
      const candidateCount = clampInt(elements.candidateCount.value, state.config.candidateCount, 50, 2000);
      const minGroupSize = Math.floor(teams.length / groupCount);
      if (minGroupSize < 2) errors.push(`${teams.length} 个参赛项无法分为 ${groupCount} 组，每组至少需要 2 项`);
      if (qualifierCount > minGroupSize) errors.push(`每组晋级数不能超过最小组人数（当前为 ${minGroupSize}）`);
      if (groupCount * qualifierCount > 32) errors.push('淘汰赛晋级总数不能超过 32');
      const handicap = {
        enabled: !!elements.handicapEnabled.checked,
        pointsPerFemale: clampInt(elements.handicapPerFemale.value, 4, 0, 10),
        maxPoints: clampInt(elements.handicapMax.value, 8, 0, 20),
      };
      state.config = {
        ...state.config,
        entryCount: teams.length,
        groupCount,
        qualifiersPerGroup: qualifierCount,
        candidateCount,
        handicap,
      };
      elements.entryCount.value = String(teams.length);
      elements.groupCount.value = String(groupCount);
      elements.qualifierCount.value = String(qualifierCount);
      elements.candidateCount.value = String(candidateCount);
      elements.handicapPerFemale.value = String(handicap.pointsPerFemale);
      elements.handicapMax.value = String(handicap.maxPoints);
      return errors;
    }

    function groupNames() {
      return state.groups
        ? Object.keys(state.groups).sort((a, b) => Core.GROUP_LABELS.indexOf(a) - Core.GROUP_LABELS.indexOf(b))
        : [];
    }

    function activeGroups() {
      return state.bracketEditMode && state.groupEditDraft
        ? state.groupEditDraft
        : state.groups;
    }

    function groupEditingAllowed() {
      const hasRecordedScore = Object.values(state.groupMatches || {})
        .some(matches => (matches || []).some(match => !!match.score));
      const hasConfirmedRanking = Object.values(state.rankingLocks || {}).some(Boolean);
      return !hasRecordedScore && !hasConfirmedRanking;
    }

    function sameGroupEditItem(a, b) {
      return !!a && !!b && a.groupName === b.groupName && a.entryId === b.entryId;
    }

    function swapGroupEditEntries(sourceItem, targetItem) {
      if (!state.bracketEditMode || !state.groupEditDraft || !groupEditingAllowed()) return;
      if (sameGroupEditItem(sourceItem, targetItem)) {
        state.groupSelectedItem = null;
        renderResult();
        return;
      }
      const sourceGroup = state.groupEditDraft[sourceItem.groupName] || [];
      const targetGroup = state.groupEditDraft[targetItem.groupName] || [];
      const sourceIndex = sourceGroup.findIndex(entry => entry.id === sourceItem.entryId);
      const targetIndex = targetGroup.findIndex(entry => entry.id === targetItem.entryId);
      if (sourceIndex < 0 || targetIndex < 0) return;
      [sourceGroup[sourceIndex], targetGroup[targetIndex]] = [targetGroup[targetIndex], sourceGroup[sourceIndex]];
      state.bracketEditDirty = true;
      state.groupDragItem = null;
      state.groupSelectedItem = null;
      renderResult();
    }

    function groupsAreRanked() {
      const names = groupNames();
      return names.length > 0 && names.every(name => !!state.rankingLocks[name]);
    }

    function refreshBracketBlueprint() {
      const names = groupNames();
      state.bracketEditMode = false;
      state.bracketEditDraft = null;
      state.bracketEditDirty = false;
      state.bracketDragSlot = null;
      state.bracketSelectedSlot = null;
      state.groupEditDraft = null;
      state.groupDragItem = null;
      state.groupSelectedItem = null;
      if (!names.length) {
        state.knockout = null;
        state.knockoutProvisional = false;
        state.bracketPlacement = null;
        return;
      }
      const locks = Core.createProvisionalRankingLocks(
        names,
        state.config.qualifiersPerGroup,
        state.rankingLocks
      );
      let knockout = Core.createKnockout(locks, state.generatedAt || undefined);
      if (Array.isArray(state.bracketPlacement) && state.bracketPlacement.length) {
        const placed = Core.applyFirstRoundSeedPlacement(knockout, state.bracketPlacement, locks);
        if (Core.getFirstRoundSeedPlacement(placed)) knockout = placed;
      }
      state.bracketPlacement = Core.getFirstRoundSeedPlacement(knockout);
      state.knockout = knockout;
      state.knockoutProvisional = !groupsAreRanked();
      state.knockout.provisional = state.knockoutProvisional;
    }

    function provisionalSeedName(seed) {
      const match = /^([A-Z])(\d+)$/.exec(seed || '');
      return match ? `${match[1]} 组第 ${match[2]}` : seed;
    }

    function activeKnockout() {
      return state.bracketEditMode ? state.bracketEditDraft : state.knockout;
    }

    function sameBracketSlot(a, b) {
      return !!a && !!b && a.matchId === b.matchId && a.side === b.side;
    }

    function beginBracketEdit() {
      if (!state.canEditTournament || !state.knockout) return;
      state.bracketEditDraft = JSON.parse(JSON.stringify(state.knockout));
      state.groupEditDraft = JSON.parse(JSON.stringify(state.groups));
      state.bracketEditMode = true;
      state.bracketEditDirty = false;
      state.bracketDragSlot = null;
      state.bracketSelectedSlot = null;
      state.groupDragItem = null;
      state.groupSelectedItem = null;
      renderResult();
    }

    function cancelBracketEdit() {
      state.bracketEditMode = false;
      state.bracketEditDraft = null;
      state.groupEditDraft = null;
      state.bracketEditDirty = false;
      state.bracketDragSlot = null;
      state.bracketSelectedSlot = null;
      state.groupDragItem = null;
      state.groupSelectedItem = null;
      renderResult();
    }

    function saveBracketEdit() {
      if (!state.bracketEditMode || !state.bracketEditDraft) return;
      const nextPlacement = Core.getFirstRoundSeedPlacement(state.bracketEditDraft);
      const groupsChanged = !!state.groupEditDraft
        && JSON.stringify(state.groupEditDraft) !== JSON.stringify(state.groups);
      state.bracketEditMode = false;
      state.bracketEditDirty = false;
      state.bracketDragSlot = null;
      state.bracketSelectedSlot = null;
      state.groupDragItem = null;
      state.groupSelectedItem = null;
      state.bracketPlacement = nextPlacement;
      if (groupsChanged) {
        state.groups = JSON.parse(JSON.stringify(state.groupEditDraft));
        state.groupMatches = Core.generateGroupMatches(state.groups);
        state.rankingLocks = Object.fromEntries(groupNames().map(name => [name, null]));
        state.knockoutProvisional = true;
        state.bracketEditDraft = null;
        state.groupEditDraft = null;
        refreshBracketBlueprint();
        showToast('分组与签位修改已保存，小组赛程和淘汰签位已重新生成', 'success');
      } else {
        state.knockout = JSON.parse(JSON.stringify(state.bracketEditDraft));
        state.bracketEditDraft = null;
        state.groupEditDraft = null;
        showToast(
          state.knockoutProvisional
            ? '签位修改已保存，小组排名确认后会按新站位填入真实选手'
            : '签位修改已保存，淘汰赛比分已按新签位重置',
          'success'
        );
      }
      persistDraft();
      renderResult();
    }

    function swapBracketEditSlots(sourceSlot, targetSlot) {
      if (!state.bracketEditMode || !state.bracketEditDraft) return;
      if (sameBracketSlot(sourceSlot, targetSlot)) {
        state.bracketSelectedSlot = null;
        renderResult();
        return;
      }
      state.bracketEditDraft = Core.swapKnockoutTeamSlots(
        state.bracketEditDraft,
        sourceSlot,
        targetSlot
      );
      state.bracketEditDirty = true;
      state.bracketDragSlot = null;
      state.bracketSelectedSlot = null;
      renderResult();
    }

    function allGroupEntries() {
      if (!state.groups) return state.entries.slice();
      return groupNames().flatMap(name => activeGroups()[name] || []);
    }

    function teamById(id) {
      if (!id) return null;
      return allGroupEntries().find(team => team.id === id) || null;
    }

    function shortTeamName(team) {
      if (!team || !Array.isArray(team.players)) return '待定';
      return team.players.map(player => player.name).filter(Boolean).join(' / ') || '待定';
    }

    function teamLabel(team) {
      if (!team || !Array.isArray(team.players)) return '';
      return team.players
        .map(player => `${player.name || '未命名'} · ${player.level}级 · ${player.gender === 'F' ? '女' : '男'}`)
        .join(' / ');
    }

    function teamLevel(team) {
      if (!team) return 0;
      return Number(team.totalLevel) || (team.players || []).reduce((sum, player) => sum + (Number(player.level) || 0), 0);
    }

    function seedByTeamId() {
      const map = new Map();
      Object.keys(state.rankingLocks || {}).forEach(group => {
        const lock = state.rankingLocks[group];
        if (!lock) return;
        (lock.seeds || []).forEach(seed => map.set(seed.teamId, seed.seed));
      });
      return map;
    }

    function handicapText(team1, team2) {
      if (!team1 || !team2) return '';
      const handicap = state.config.handicap || DEFAULT_CONFIG.handicap;
      if (!handicap.enabled) return '男女让分已关闭';
      const diff = (team1.femaleCount || 0) - (team2.femaleCount || 0);
      if (diff === 0) return '双方女选手人数相同 · 不让分';
      const points = Math.min(Math.abs(diff) * handicap.pointsPerFemale, handicap.maxPoints);
      if (points <= 0) return '当前让分规则为 0 分';
      if (diff > 0) return `${shortTeamName(team1)} 开局 +${points}（女选手多 ${diff} 人）`;
      return `${shortTeamName(team2)} 开局 +${points}（女选手多 ${Math.abs(diff)} 人）`;
    }

    function renderGroupOverview(groupName, entries, groupIndex) {
      const matches = (state.groupMatches || {})[groupName] || [];
      const standings = Core.computeStandings(groupName, entries, matches);
      const editable = state.bracketEditMode && groupEditingAllowed();
      const displayRows = editable
        ? entries.map((team, index) => ({ team, rank: index + 1 }))
        : standings;
      const completion = matches.filter(match => Core.validateSingleScore(match.score).valid).length;
      const progress = matches.length ? Math.round((completion / matches.length) * 100) : 0;
      const qualifiers = Math.min(state.config.qualifiersPerGroup, standings.length);
      const lock = state.rankingLocks[groupName];
      return `
        <article class="group-ticket group-tone-${groupIndex % 4}" data-group="${groupName}">
          <header class="group-ticket-head">
            <span class="group-letter">${escapeHtml(groupName)}</span>
            <div>
              <h3>${escapeHtml(groupName)} 组</h3>
              <p>${entries.length} ${formatUnit(state.config.format)} · 单循环 ${matches.length} 场</p>
            </div>
            <span class="qualify-tag">前 ${qualifiers} 晋级</span>
          </header>
          <ol class="group-member-list">
            ${displayRows.map((row, index) => {
              const item = { groupName, entryId: row.team.id };
              const selected = sameGroupEditItem(state.groupSelectedItem, item);
              return `
              <li
                class="${index < qualifiers ? 'is-qualifying' : ''} ${editable ? 'is-group-swappable' : ''} ${selected ? 'is-selected' : ''}"
                ${editable ? `draggable="true" role="button" tabindex="0" aria-pressed="${selected}" data-edit-group="${groupName}" data-edit-entry-id="${row.team.id}" aria-label="拖动 ${escapeHtml(shortTeamName(row.team))} 更换分组"` : ''}
              >
                <span class="member-seed">${escapeHtml(groupName)}${index + 1}</span>
                <span class="member-name">${escapeHtml(shortTeamName(row.team))}</span>
                <span class="member-level">${teamLevel(row.team)}</span>
              </li>
            `;
            }).join('')}
          </ol>
          <footer class="group-ticket-foot">
            <span>${lock ? '排名已确认' : `${completion} / ${matches.length} 场完成`}</span>
            <span class="progress-track"><i style="width:${progress}%"></i></span>
          </footer>
        </article>
      `;
    }

    function renderScoreInputs(match, disabled) {
      const score = match.score || {};
      return `
        <div class="score-editor">
          <input type="number" inputmode="numeric" min="0" max="30" data-score-side="team1" value="${score.team1 ?? ''}" ${disabled || !state.canEditTournament ? 'disabled' : ''} aria-label="左侧比分">
          <span class="score-separator">:</span>
          <input type="number" inputmode="numeric" min="0" max="30" data-score-side="team2" value="${score.team2 ?? ''}" ${disabled || !state.canEditTournament ? 'disabled' : ''} aria-label="右侧比分">
        </div>
      `;
    }

    function renderScheduleMatch(match, locked) {
      const team1 = teamById(match.team1Id);
      const team2 = teamById(match.team2Id);
      const validation = match.score ? Core.validateSingleScore(match.score) : { valid: true, message: '' };
      return `
        <div class="schedule-match" data-group="${match.group}" data-match-id="${match.id}">
          <div class="schedule-teams">
            <strong>${escapeHtml(shortTeamName(team1))} <span>vs</span> ${escapeHtml(shortTeamName(team2))}</strong>
            <small>${escapeHtml(handicapText(team1, team2))}</small>
          </div>
          ${renderScoreInputs(match, locked)}
          ${validation.valid ? '' : `<div class="score-error">${escapeHtml(validation.message)}</div>`}
        </div>
      `;
    }

    function renderStandings(groupName, entries, matches) {
      const standings = Core.computeStandings(groupName, entries, matches);
      return `
        <div class="standings-wrap">
          <table class="standings-table">
            <thead>
              <tr>
                <th colspan="8">${escapeHtml(groupName)} 组排名 <span>${Core.RANKING_RULE_LABEL}</span></th>
              </tr>
              <tr>
                <th>#</th><th>${state.config.format === 'singles' ? '选手' : '组合'}</th><th>场</th><th>胜</th><th>负</th><th>得分</th><th>失分</th><th>净胜</th>
              </tr>
            </thead>
            <tbody>
              ${standings.map(row => `
                <tr class="${row.rank <= state.config.qualifiersPerGroup ? 'qualifying-row' : ''}">
                  <td class="rank-cell">${row.rank}</td>
                  <td>${escapeHtml(shortTeamName(row.team))}${row.needsManualDecision ? '<small class="manual-flag">需手动裁定</small>' : ''}</td>
                  <td>${row.played}</td>
                  <td>${row.wins}</td>
                  <td>${row.losses}</td>
                  <td>${row.pointsFor}</td>
                  <td>${row.pointsAgainst}</td>
                  <td>${row.pointDiff > 0 ? '+' : ''}${row.pointDiff}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    function renderGroupDetail(groupName) {
      const entries = state.groups[groupName] || [];
      const matches = (state.groupMatches || {})[groupName] || [];
      const completion = matches.filter(match => Core.validateSingleScore(match.score).valid).length;
      const lock = state.rankingLocks[groupName];
      const confirmState = Core.canConfirmGroup(
        Core.computeStandings(groupName, entries, matches),
        matches,
        state.config.qualifiersPerGroup
      );
      const open = state.openGroups.has(groupName);
      return `
        <details class="group-detail" data-group-detail="${groupName}" ${open ? 'open' : ''}>
          <summary>
            <span class="detail-group-letter">${escapeHtml(groupName)}</span>
            <span class="detail-summary-copy">
              <strong>${escapeHtml(groupName)} 组比分与排名</strong>
              <small>${completion} / ${matches.length} 场已完成${lock ? ' · 排名已确认' : ''}</small>
            </span>
            <span class="detail-progress">${matches.length ? Math.round(completion / matches.length * 100) : 0}%</span>
            <span class="detail-chevron" aria-hidden="true"></span>
          </summary>
          <div class="group-detail-body">
            <div class="schedule-list">
              ${matches.map(match => renderScheduleMatch(match, !!lock || state.bracketEditMode)).join('')}
            </div>
            ${renderStandings(groupName, entries, matches)}
            <div class="group-detail-actions">
              ${lock
                ? `<button class="btn btn-quiet unlock-ranking-btn" data-group="${groupName}" ${state.canEditTournament && !state.bracketEditMode ? '' : 'disabled'}>解锁排名</button>
                   <span class="lock-note">${lock.seeds.map(seed => `${escapeHtml(seed.seed)} ${escapeHtml(shortTeamName(teamById(seed.teamId)))}`).join(' · ')}</span>`
                : `<button class="btn btn-primary confirm-ranking-btn" data-group="${groupName}" ${confirmState.ok && state.canEditTournament && !state.bracketEditMode ? '' : 'disabled'}>确认排名</button>
                   <span class="lock-note">${escapeHtml(confirmState.message || `将锁定 ${groupName}1-${groupName}${state.config.qualifiersPerGroup} 名次`)}</span>`}
            </div>
          </div>
        </details>
      `;
    }

    function seriesWins(games) {
      let team1 = 0;
      let team2 = 0;
      (games || []).forEach(game => {
        if (!game || (!game.team1 && !game.team2)) return;
        if (Number(game.team1) > Number(game.team2)) team1 += 1;
        else if (Number(game.team2) > Number(game.team1)) team2 += 1;
      });
      return { team1, team2 };
    }

    function needsThirdGame(games) {
      const first = games && games[0] && Core.validateSingleScore(games[0]).valid
        ? Math.sign(Number(games[0].team1) - Number(games[0].team2))
        : 0;
      const second = games && games[1] && Core.validateSingleScore(games[1]).valid
        ? Math.sign(Number(games[1].team1) - Number(games[1].team2))
        : 0;
      return first !== 0 && second !== 0 && first !== second;
    }

    function renderSeriesEditor(match, disabled) {
      const games = match.games || [];
      const wins = seriesWins(games);
      return `
        <details class="series-editor">
          <summary>三局两胜 · ${wins.team1}:${wins.team2}</summary>
          ${[0, 1, 2].map(index => {
            const game = games[index] || {};
            const thirdDisabled = index === 2 && !needsThirdGame(games);
            return `
              <div class="game-row">
                <span>第 ${index + 1} 局</span>
                <input type="number" inputmode="numeric" min="0" max="30" data-game-index="${index}" data-score-side="team1" value="${game.team1 ?? ''}" ${thirdDisabled || disabled || !state.canEditTournament ? 'disabled' : ''} aria-label="第 ${index + 1} 局左侧比分">
                <i>:</i>
                <input type="number" inputmode="numeric" min="0" max="30" data-game-index="${index}" data-score-side="team2" value="${game.team2 ?? ''}" ${thirdDisabled || disabled || !state.canEditTournament ? 'disabled' : ''} aria-label="第 ${index + 1} 局右侧比分">
              </div>
            `;
          }).join('')}
        </details>
      `;
    }

    function renderBracketSide(match, side, seedMap) {
      const teamId = side === 'team1' ? match.team1Id : match.team2Id;
      const source = side === 'team1' ? match.source1 : match.source2;
      const team = teamById(teamId);
      const knockout = activeKnockout();
      const firstRoundKey = knockout && knockout.roundOrder
        ? knockout.roundOrder[0]
        : null;
      const isFirstRound = match.roundKey === firstRoundKey;
      const isSeedPlaceholder = String(teamId || '').startsWith('__seed__:');
      const seed = seedMap.get(teamId) || ((teamId && !isSeedPlaceholder) || !isFirstRound ? '' : source);
      const placeholder = match.isBye && !isSeedPlaceholder
        ? '轮空'
        : (isFirstRound ? provisionalSeedName(source) : source);
      const isWinner = match.winnerId && match.winnerId === teamId;
      const canSwap = state.bracketEditMode
        && state.canEditTournament
        && isFirstRound
        && !!teamId;
      const slot = { matchId: match.id, side };
      const isSelected = sameBracketSlot(state.bracketSelectedSlot, slot);
      const teamName = team ? shortTeamName(team) : placeholder || '待定';
      return `
        <div
          class="bracket-side ${isWinner ? 'is-winner' : ''} ${team ? '' : 'is-placeholder'} ${canSwap ? 'is-swappable' : ''} ${isSelected ? 'is-selected' : ''}"
          ${canSwap ? `draggable="true" role="button" tabindex="0" aria-pressed="${isSelected}" data-slot-match-id="${match.id}" data-slot-side="${side}" aria-label="交换 ${escapeHtml(teamName)} 的签位"` : ''}
        >
          <span class="bracket-seed">${escapeHtml(seed || '待定')}</span>
          <span class="bracket-team-name">${escapeHtml(teamName)}</span>
        </div>
      `;
    }

    function renderBracketMatch(match, isThirdPlace) {
      const seedMap = seedByTeamId();
      const ready = !!(match.team1Id && match.team2Id);
      const isSeries = match.scoreMode === 'bestOfThree';
      const scoringReady = !state.knockoutProvisional && !state.bracketEditMode;
      const knockout = activeKnockout();
      const isFirstRound = !!knockout
        && match.roundKey === (knockout.roundOrder || [])[0];
      const validation = isSeries
        ? (match.games ? Core.validateBestOfThree(match.games) : { valid: true, message: '' })
        : (match.score ? Core.validateSingleScore(match.score) : { valid: true, message: '' });
      const status = state.bracketEditMode
        ? (isFirstRound ? '可交换' : '等待晋级')
        : (state.knockoutProvisional
          ? '签位预排'
          : (match.isBye ? '轮空晋级' : (match.winnerId ? '已结束' : (ready ? '待录入' : '等待晋级'))));
      return `
        <article
          class="bracket-match ${isThirdPlace ? 'is-third-place' : ''} ${match.winnerId ? 'has-result' : ''} ${match.isBye ? 'is-bye' : ''} ${state.bracketEditMode ? 'is-editing' : ''}"
          data-ko-match-id="${match.id}"
          data-round-key="${match.roundKey}"
          data-score-mode="${match.scoreMode}"
          data-next-match-id="${match.nextMatchId || ''}"
        >
          <header>
            <span>${escapeHtml(match.label)}</span>
            <small>${escapeHtml(status)}</small>
          </header>
          <div class="bracket-match-teams">
            ${renderBracketSide(match, 'team1', seedMap)}
            ${renderBracketSide(match, 'team2', seedMap)}
            ${!isSeries ? `
              <div class="bracket-score-editor">
                <input type="number" inputmode="numeric" min="0" max="30" data-score-side="team1" value="${(match.score || {}).team1 ?? ''}" ${!scoringReady || !ready || match.isBye || !state.canEditTournament ? 'disabled' : ''} aria-label="${escapeHtml(match.label)}左侧比分">
                <span>:</span>
                <input type="number" inputmode="numeric" min="0" max="30" data-score-side="team2" value="${(match.score || {}).team2 ?? ''}" ${!scoringReady || !ready || match.isBye || !state.canEditTournament ? 'disabled' : ''} aria-label="${escapeHtml(match.label)}右侧比分">
              </div>
            ` : ''}
          </div>
          ${match.isBye ? '<div class="bye-note">本轮轮空，自动进入下一轮</div>' : ''}
          ${isSeries && !match.isBye ? renderSeriesEditor(match, !ready || !scoringReady) : ''}
          ${validation.valid ? '' : `<div class="score-error">${escapeHtml(validation.message)}</div>`}
        </article>
      `;
    }

    function renderBracketRound(round, roundIndex, bracketHeight) {
      const isFinal = round.key === 'final';
      const knockout = activeKnockout();
      const thirdPlace = knockout && (knockout.rounds.thirdPlace || [])[0];
      return `
        <section class="bracket-round bracket-round-${roundIndex}" data-round-key="${round.key}">
          <header class="bracket-round-head">
            <span class="round-number">${String(roundIndex + 1).padStart(2, '0')}</span>
            <div>
              <strong>${escapeHtml(round.shortLabel)}</strong>
              <small>${round.matches.length} 场 · ${round.key === 'final' ? '三局两胜' : '单局 21 分'}</small>
            </div>
          </header>
          <div class="bracket-round-list" style="min-height:${bracketHeight}px">
            ${round.matches.map(match => renderBracketMatch(match, false)).join('')}
            ${isFinal && thirdPlace ? `
              <div class="third-place-divider"><span>季军赛</span></div>
              ${renderBracketMatch(thirdPlace, true)}
            ` : ''}
          </div>
        </section>
      `;
    }

    function renderPodium() {
      if (state.bracketEditMode) return '';
      const knockout = activeKnockout();
      if (!knockout) return '';
      const final = (knockout.rounds.final || [])[0];
      const third = (knockout.rounds.thirdPlace || [])[0];
      if (!final || !final.winnerId) return '';
      return `
        <div class="podium-strip">
          <div><span>冠军</span><strong>${escapeHtml(shortTeamName(teamById(final.winnerId)))}</strong></div>
          <div><span>亚军</span><strong>${escapeHtml(shortTeamName(teamById(final.loserId)))}</strong></div>
          <div><span>季军</span><strong>${escapeHtml(third && third.winnerId ? shortTeamName(teamById(third.winnerId)) : '待定')}</strong></div>
        </div>
      `;
    }

    function renderBracket() {
      const knockout = activeKnockout();
      if (!knockout) {
        const locked = groupNames().filter(name => state.rankingLocks[name]).length;
        return `
          <div class="bracket-placeholder">
            <span class="placeholder-mark">⌁</span>
            <strong>淘汰赛签位待生成</strong>
            <p>已确认 ${locked} / ${groupNames().length} 个小组排名。所有小组确认后，系统会按各组名次自动落位。</p>
          </div>
          ${renderPodium()}
        `;
      }

      const rounds = Core.getKnockoutRounds(knockout);
      const firstRoundMatches = rounds.length ? rounds[0].matches.length : 1;
      const bracketHeight = Math.max(430, firstRoundMatches * 138);
      const lockedCount = groupNames().filter(name => state.rankingLocks[name]).length;
      const canEditBracket = state.canEditTournament;
      const editUnavailableReason = !state.canEditTournament
        ? '只有比赛创建者可以编辑签位'
        : '';
      const statusClass = state.bracketEditMode
        ? 'is-editing'
        : (state.knockoutProvisional ? 'is-provisional' : 'is-ready');
      const statusMark = state.bracketEditMode
        ? '编辑'
        : (state.knockoutProvisional ? '预排' : '就绪');
      const editInstruction = groupEditingAllowed()
        ? '拖动小组参赛项可交换分组，也可拖动或点选首轮签位调整对阵。点击“保存修改”后统一生效；分组变更会重新生成小组赛程。'
        : '已有小组比分或已确认排名，分组名单已锁定；仍可拖动或点选首轮签位调整淘汰赛对阵。';
      const statusText = state.bracketEditMode
        ? editInstruction
        : (state.knockoutProvisional
          ? `签位图已按赛制自动排好；已确认 ${lockedCount} / ${groupNames().length} 组。现在可以直接调整首轮站位，排名确认后会按已保存站位填入真实选手。`
          : (state.canEditTournament
            ? '所有小组排名已确认，淘汰赛比分现在可以录入，也可以手动调整首轮签位。'
            : '所有小组排名已确认。当前为只读访问，只有比赛创建者可以手动编辑签位。'));
      return `
        <div class="bracket-status-banner ${statusClass}">
          <span class="bracket-status-mark">${statusMark}</span>
          <p>${statusText}</p>
          ${state.bracketEditMode ? `
            <div class="bracket-status-actions">
              <button class="btn btn-quiet bracket-cancel-edit-btn" type="button">取消</button>
              <button class="btn btn-primary bracket-save-edit-btn" type="button" ${state.bracketEditDirty ? '' : 'disabled'}>保存修改</button>
            </div>
          ` : `
            <div class="bracket-status-actions">
              <button
                class="btn btn-quiet edit-bracket-btn"
                type="button"
                ${canEditBracket ? '' : 'disabled'}
                ${editUnavailableReason ? `title="${escapeHtml(editUnavailableReason)}"` : ''}
              >编辑分组与签位</button>
            </div>
          `}
        </div>
        <div class="bracket-canvas" data-bracket-canvas>
          <svg class="bracket-connectors" data-bracket-connectors aria-hidden="true"></svg>
          <div class="bracket-rounds" style="--bracket-round-count:${rounds.length}">
            ${rounds.map((round, index) => renderBracketRound(round, index, bracketHeight)).join('')}
          </div>
        </div>
        ${renderPodium()}
      `;
    }

    function renderResult() {
      if (!state.groups || !state.metrics) {
        elements.resultPanel.innerHTML = `
          <div class="empty-result">
            <span class="empty-orbit">00</span>
            <h3>等待生成签表</h3>
            <p>填写参赛名单并选择单打或双打，设置组数与晋级席位后生成分组。</p>
            <div class="empty-steps">
              <span>① 配置赛制</span><span>② 录入名单</span><span>③ 生成并分享</span>
            </div>
          </div>
        `;
        elements.saveBtn.disabled = true;
        elements.exportImageBtn.disabled = true;
        return;
      }

      const names = groupNames();
      const totalQualifiers = names.length * state.config.qualifiersPerGroup;
      const generatedAt = state.generatedAt ? new Date(state.generatedAt).toLocaleString('zh-CN') : '';
      elements.resultPanel.innerHTML = `
        <div class="sign-sheet">
          <header class="sign-sheet-head">
            <div>
              <span class="sheet-kicker">Tournament Sheet · ${escapeHtml(formatLabel(state.config.format))}</span>
              <h2 id="sheet-title">${escapeHtml(elements.name.value.trim() || '羽毛球比赛签表')}</h2>
              <p>${state.config.entryCount} ${formatUnit(state.config.format)} · ${names.length} 组单循环 · ${totalQualifiers} 个晋级签位 · 冠亚季军</p>
            </div>
            <div class="sheet-rule-chips">
              <span>单局 21 分</span>
              <span>决赛三局两胜</span>
              <span>${state.config.handicap.enabled ? `让分 ${state.config.handicap.pointsPerFemale} 分/人` : '不让分'}</span>
              <span>${escapeHtml(generatedAt)}</span>
            </div>
          </header>

          <div class="sheet-body">
            <section class="group-stage-panel">
              <div class="sheet-stage-head">
                <span class="stage-code">01</span>
                <div>
                  <h3>小组赛</h3>
                  <p>${names.length} 组 × 约 ${Math.round(state.config.entryCount / names.length)} ${formatUnit(state.config.format)} · 每组前 ${state.config.qualifiersPerGroup} 名晋级</p>
                </div>
                <span class="stage-badge">${state.config.entryCount} ${formatUnit(state.config.format)}</span>
              </div>
              <div class="group-overview-list">
                ${names.map((name, index) => renderGroupOverview(name, activeGroups()[name] || [], index)).join('')}
              </div>
            </section>

            <section class="knockout-stage-panel">
              <div class="sheet-stage-head">
                <span class="stage-code warm">02</span>
                <div>
                  <h3>淘汰赛</h3>
                  <p>${totalQualifiers} 个签位 · 自动落位 · 胜者晋级，半决赛负者进入季军赛</p>
                </div>
                <span class="stage-badge accent">${totalQualifiers} 强</span>
              </div>
              ${renderBracket()}
            </section>
          </div>

          ${state.bracketEditMode ? `
            <div class="score-edit-notice">
              <strong>分组与签位编辑中</strong>
              <span>${groupEditingAllowed()
                ? '可拖动小组参赛项交换分组，也可调整首轮签位。保存后才生效。'
                : '已有小组比分或已确认排名，仅可调整淘汰赛签位。重新分组请先重新生成比赛。'}</span>
            </div>
          ` : `
            <div class="sheet-operations">
              <div class="operations-head">
                <div>
                  <span class="sheet-kicker">Score Desk</span>
                  <h3>比分与排名</h3>
                </div>
                <p>签位已自动预排；完成并确认小组排名后，真实选手会自动填入对应签位。</p>
              </div>
              <div class="group-detail-grid">
                ${names.map(renderGroupDetail).join('')}
              </div>
            </div>
          `}
        </div>
      `;
      elements.saveBtn.disabled = state.bracketEditMode;
      elements.exportImageBtn.disabled = state.bracketEditMode;
      window.requestAnimationFrame(drawBracketConnectors);
    }

    function drawBracketConnectors() {
      const canvas = elements.resultPanel.querySelector('[data-bracket-canvas]');
      const svg = canvas && canvas.querySelector('[data-bracket-connectors]');
      if (!canvas || !svg) return;
      const canvasRect = canvas.getBoundingClientRect();
      const canvasWidth = Math.max(canvas.scrollWidth, canvasRect.width);
      const canvasHeight = Math.max(canvas.scrollHeight, canvasRect.height);
      const matchElements = Array.from(canvas.querySelectorAll('.bracket-match[data-ko-match-id]'));
      const byId = new Map(matchElements.map(element => [element.dataset.koMatchId, element]));
      svg.setAttribute('viewBox', `0 0 ${canvasWidth} ${canvasHeight}`);
      svg.setAttribute('width', String(canvasWidth));
      svg.setAttribute('height', String(canvasHeight));
      svg.innerHTML = '';

      matchElements.forEach(source => {
        const targetId = source.dataset.nextMatchId;
        const target = targetId && byId.get(targetId);
        if (!target) return;
        const sourceRect = source.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const x1 = sourceRect.right - canvasRect.left + canvas.scrollLeft;
        const y1 = sourceRect.top - canvasRect.top + canvas.scrollTop + sourceRect.height / 2;
        const x2 = targetRect.left - canvasRect.left + canvas.scrollLeft;
        const y2 = targetRect.top - canvasRect.top + canvas.scrollTop + targetRect.height / 2;
        const midX = x1 + (x2 - x1) / 2;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`);
        path.setAttribute('class', source.closest('.bracket-match').classList.contains('has-result') ? 'is-resolved' : '');
        svg.appendChild(path);
      });
    }

    function currentPayload() {
      const roster = readRoster(false);
      return {
        type: 'tournament_grouping',
        name: elements.name.value.trim() || '羽毛球比赛分组',
        config: { ...state.config, entryCount: roster.teams.length },
        format: state.config.format,
        entryCount: roster.teams.length,
        candidateCount: state.config.candidateCount,
        teams: roster.teams,
        groups: state.groups,
        metrics: state.metrics,
        generatedAt: state.generatedAt,
        groupMatches: state.groupMatches,
        rankingLocks: state.rankingLocks,
        knockout: state.knockout,
        knockoutProvisional: state.knockoutProvisional,
        bracketPlacement: state.bracketPlacement,
        rulesVersion: Core.RULES_VERSION,
      };
    }

    function persistDraft() {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(currentPayload()));
      } catch (_) {
        // localStorage may be unavailable in private browsing.
      }
    }

    function normalizeEntriesFromPayload(payload) {
      const format = payload.config && payload.config.format === 'singles' ? 'singles' : 'doubles';
      const teams = Array.isArray(payload.teams) ? payload.teams : [];
      const count = clampInt(payload.entryCount || teams.length, 16, 4, MAX_ENTRIES);
      return createDefaultEntries(count, format, teams);
    }

    function applyPayload(payload) {
      const normalized = Core.ensureTournamentState(payload);
      const entries = normalizeEntriesFromPayload(normalized);
      const rawHandicap = (normalized.config && normalized.config.handicap) || {};
      state.config = {
        format: normalized.config.format,
        entryCount: entries.length,
        groupCount: clampInt(normalized.config.groupCount, 4, 2, MAX_GROUPS),
        qualifiersPerGroup: clampInt(normalized.config.qualifiersPerGroup, 2, 1, 8),
        candidateCount: clampInt(normalized.config.candidateCount, 500, 50, 2000),
        handicap: {
          enabled: rawHandicap.enabled ?? (normalized.config.format === 'doubles'),
          pointsPerFemale: clampInt(rawHandicap.pointsPerFemale, 4, 0, 10),
          maxPoints: clampInt(rawHandicap.maxPoints, 8, 0, 20),
        },
      };
      state.entries = entries;
      state.groups = normalized.groups || null;
      state.metrics = normalized.metrics || null;
      state.generatedAt = normalized.generatedAt || null;
      state.groupMatches = normalized.groupMatches || {};
      state.rankingLocks = normalized.rankingLocks || {};
      state.knockout = normalized.knockout || null;
      state.knockoutProvisional = false;
      state.bracketPlacement = Array.isArray(normalized.bracketPlacement)
        ? normalized.bracketPlacement.slice()
        : Core.getFirstRoundSeedPlacement(state.knockout);
      state.bracketEditMode = false;
      state.bracketEditDraft = null;
      state.bracketEditDirty = false;
      state.bracketDragSlot = null;
      state.bracketSelectedSlot = null;
      state.groupEditDraft = null;
      state.groupDragItem = null;
      state.groupSelectedItem = null;
      state.latestRemoteUpdatedAt = normalized.updatedAt || null;
      state.rosterDrafts[state.config.format] = JSON.parse(JSON.stringify(entries));
      state.openGroups = new Set([groupNames()[0] || 'A']);
      const hasSeedPlaceholders = Core.allKnockoutMatches(state.knockout)
        .some(match => String(match.team1Id || '').startsWith('__seed__:')
          || String(match.team2Id || '').startsWith('__seed__:'));
      if (state.groups && (!groupsAreRanked() || !state.knockout || hasSeedPlaceholders)) {
        refreshBracketBlueprint();
      } else if (groupsAreRanked() && !state.knockout) {
        refreshBracketBlueprint();
      }

      elements.name.value = normalized.name || '';
      elements.entryCount.value = String(entries.length);
      elements.groupCount.value = String(state.config.groupCount);
      elements.qualifierCount.value = String(state.config.qualifiersPerGroup);
      elements.candidateCount.value = String(state.config.candidateCount);
      elements.handicapEnabled.checked = state.config.handicap.enabled;
      elements.handicapPerFemale.value = String(state.config.handicap.pointsPerFemale);
      elements.handicapMax.value = String(state.config.handicap.maxPoints);
      renderEntryInputs(entries);
      syncFormatControls();
      updateConfigSummary();
      refreshEditControls();
      renderResult();
    }

    function generateTournament() {
      const { teams, errors } = readRoster(true);
      const configErrors = validateConfiguration(teams);
      const allErrors = [...errors, ...configErrors];
      if (allErrors.length) {
        showError(allErrors);
        return;
      }
      showError([]);
      updateConfigSummary();

      try {
        const result = Core.generateBalancedGroups(teams, {
          groupCount: state.config.groupCount,
          tries: state.config.candidateCount,
        });
        state.groups = result.groups;
        state.metrics = result.metrics;
        state.groupMatches = Core.generateGroupMatches(result.groups);
        state.rankingLocks = Object.fromEntries(groupNames().map(name => [name, null]));
        state.generatedAt = new Date().toISOString();
        state.bracketPlacement = null;
        refreshBracketBlueprint();
        state.openGroups = new Set([groupNames()[0] || 'A']);
        showToast('分组、小组赛程和淘汰赛签位已自动生成', 'success');
        persistDraft();
        renderResult();
      } catch (error) {
        showError([error.message || String(error)]);
      }
    }

    function updateGroupScore(input) {
      const card = input.closest('.schedule-match');
      if (!card || !state.canEditTournament) return;
      const groupName = card.dataset.group;
      if (state.rankingLocks[groupName]) return;
      const match = (state.groupMatches[groupName] || []).find(item => item.id === card.dataset.matchId);
      if (!match) return;
      const team1Raw = card.querySelector('input[data-score-side="team1"]').value;
      const team2Raw = card.querySelector('input[data-score-side="team2"]').value;
      match.score = team1Raw === '' && team2Raw === '' ? null : {
        team1: Number(team1Raw),
        team2: Number(team2Raw),
      };
      refreshBracketBlueprint();
      persistDraft();
      renderResult();
    }

    function updateKnockoutScore(input) {
      const card = input.closest('.bracket-match');
      if (!card || !state.knockout || state.knockoutProvisional || state.bracketEditMode || !state.canEditTournament) return;
      const matchId = card.dataset.koMatchId;
      if (card.dataset.scoreMode === 'bestOfThree') {
        const games = [0, 1, 2].map(index => {
          const team1 = card.querySelector(`input[data-game-index="${index}"][data-score-side="team1"]`);
          const team2 = card.querySelector(`input[data-game-index="${index}"][data-score-side="team2"]`);
          if (!team1 || !team2 || (team1.value === '' && team2.value === '')) return null;
          return { team1: Number(team1.value), team2: Number(team2.value) };
        }).filter(Boolean);
        state.knockout = Core.updateKnockoutMatch(state.knockout, matchId, { games });
      } else {
        const team1 = card.querySelector('input[data-score-side="team1"]').value;
        const team2 = card.querySelector('input[data-score-side="team2"]').value;
        state.knockout = Core.updateKnockoutMatch(
          state.knockout,
          matchId,
          team1 === '' && team2 === '' ? null : {
            score: { team1: Number(team1), team2: Number(team2) },
          }
        );
      }
      persistDraft();
      renderResult();
    }

    function confirmGroup(groupName) {
      if (!state.canEditTournament || state.bracketEditMode) return;
      const standings = Core.computeStandings(
        groupName,
        state.groups[groupName] || [],
        state.groupMatches[groupName] || []
      );
      const confirmState = Core.canConfirmGroup(
        standings,
        state.groupMatches[groupName] || [],
        state.config.qualifiersPerGroup
      );
      if (!confirmState.ok) {
        showToast(confirmState.message, 'error');
        return;
      }
      state.rankingLocks[groupName] = Core.createRankingLock(
        groupName,
        standings,
        state.config.qualifiersPerGroup
      );
      refreshBracketBlueprint();
      if (groupsAreRanked()) {
        showToast(`${groupNames().length * state.config.qualifiersPerGroup} 强签位已填入真实选手`, 'success');
      } else {
        showToast(`${groupName} 组排名已确认，签位已同步更新`, 'success');
      }
      persistDraft();
      renderResult();
    }

    function unlockGroup(groupName) {
      if (!state.canEditTournament || state.bracketEditMode) return;
      const ok = !state.knockout || window.confirm('解锁排名会重置淘汰赛及淘汰赛比分，确定继续吗？');
      if (!ok) return;
      state.rankingLocks[groupName] = null;
      refreshBracketBlueprint();
      persistDraft();
      renderResult();
    }

    function readOwnerMap() {
      try {
        return JSON.parse(localStorage.getItem(OWNER_KEY) || '{}') || {};
      } catch (_) {
        return {};
      }
    }

    function isOwner(id) {
      const map = readOwnerMap();
      return !!(id && map[id]) || Share.isTournamentOwner(id);
    }

    function markOwner(id) {
      if (!id) return;
      const map = readOwnerMap();
      map[id] = { createdAt: Date.now(), lastSeenAt: Date.now() };
      localStorage.setItem(OWNER_KEY, JSON.stringify(map));
      Share.markTournamentAsOwner(id, { name: elements.name.value.trim() || '羽毛球比赛分组' });
    }

    function buildCurrentUrl() {
      return Share.buildShareURL({ id: state.shareId, data: currentPayload() });
    }

    async function saveBracketImage() {
      const sheet = elements.resultPanel.querySelector('.sign-sheet');
      if (state.bracketEditMode) {
        showToast('请先保存或取消签位编辑', 'error');
        return;
      }
      if (!sheet || !state.groups) {
        showToast('请先生成分组与签表', 'error');
        return;
      }
      if (typeof window.html2canvas !== 'function') {
        showToast('签位图组件加载失败，请刷新页面重试', 'error');
        return;
      }

      const originalText = elements.exportImageBtn.textContent;
      elements.exportImageBtn.disabled = true;
      elements.exportImageBtn.textContent = '生成图片中...';
      const clone = sheet.cloneNode(true);
      const host = document.createElement('div');
      host.className = 'bracket-export-host';
      clone.classList.add('is-exporting');
      clone.querySelector('.sheet-operations')?.remove();
      clone.querySelectorAll('.bracket-score-editor').forEach(editor => {
        const values = Array.from(editor.querySelectorAll('input')).map(input => input.value || '—');
        editor.textContent = `${values[0] || '—'} : ${values[1] || '—'}`;
        editor.style.position = 'static';
        editor.style.transform = 'none';
        editor.style.justifyContent = 'flex-end';
        editor.style.marginTop = '6px';
        editor.style.fontSize = '13px';
        editor.style.fontWeight = '800';
      });
      clone.querySelectorAll('.series-editor').forEach(editor => {
        editor.querySelectorAll('.game-row').forEach(row => row.remove());
      });

      const body = clone.querySelector('.sheet-body');
      const groupPanel = clone.querySelector('.group-stage-panel');
      const knockoutPanel = clone.querySelector('.knockout-stage-panel');
      const groupList = clone.querySelector('.group-overview-list');
      const bracketCanvas = clone.querySelector('.bracket-canvas');
      if (body) {
        body.style.display = 'grid';
        body.style.gridTemplateColumns = '340px minmax(0, 1fr)';
        body.style.gap = '28px';
      }
      if (groupPanel) groupPanel.style.minWidth = '0';
      if (knockoutPanel) {
        knockoutPanel.style.display = 'block';
        knockoutPanel.style.paddingTop = '0';
        knockoutPanel.style.paddingLeft = '24px';
        knockoutPanel.style.borderTop = '0';
        knockoutPanel.style.borderLeft = '1px dashed rgba(126, 142, 137, .3)';
      }
      if (groupList) groupList.style.display = 'flex';
      if (bracketCanvas) {
        bracketCanvas.style.overflow = 'visible';
        bracketCanvas.style.paddingBottom = '0';
      }

      clone.style.position = 'fixed';
      clone.style.top = '0';
      clone.style.left = '-20000px';
      clone.style.width = '1800px';
      clone.style.maxWidth = 'none';
      clone.style.borderRadius = '0';
      const footer = document.createElement('div');
      footer.textContent = 'Badminton Lab · 比赛签表';
      footer.style.padding = '18px 28px 24px';
      footer.style.borderTop = '1px solid #dfe4e2';
      footer.style.color = '#74808d';
      footer.style.fontSize = '13px';
      footer.style.letterSpacing = '.08em';
      clone.appendChild(footer);
      host.appendChild(clone);
      document.body.appendChild(host);

      try {
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
        await new Promise(resolve => window.requestAnimationFrame(resolve));
        const canvas = await window.html2canvas(clone, {
          backgroundColor: '#f4f8f5',
          scale: 2,
          useCORS: true,
          logging: false,
          windowWidth: 1800,
        });
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('图片生成失败');
        const title = (elements.name.value.trim() || '羽毛球比赛签表')
          .replace(/[\\/:*?"<>|]/g, '-')
          .replace(/\s+/g, ' ');
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${title}-签位图.png`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('签位图已保存为 PNG', 'success');
      } catch (error) {
        console.error(error);
        showToast(`签位图保存失败：${error.message || error}`, 'error');
      } finally {
        host.remove();
        elements.exportImageBtn.disabled = !state.groups;
        elements.exportImageBtn.textContent = originalText;
      }
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
      } catch (_) {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
    }

    function openShareModal(url, title) {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML = `
        <div class="modal">
          <span class="modal-kicker">Cloud Saved</span>
          <h3>${escapeHtml(title)}</h3>
          <p>签表已保存到 Cloudflare KV，链接中也带有压缩快照。云端暂时不可用时，仍可打开最近一次结果。</p>
          <div class="share-row">
            <input type="text" id="share-url-input" readonly value="${escapeHtml(url)}">
            <button class="btn btn-primary" id="modal-copy-btn">复制</button>
          </div>
          <div class="modal-actions">
            <button class="btn btn-quiet" id="modal-close-btn">关闭</button>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);
      const input = backdrop.querySelector('#share-url-input');
      input.focus();
      input.select();
      backdrop.querySelector('#modal-copy-btn').addEventListener('click', async () => {
        await copyText(url);
        showToast('链接已复制到剪贴板', 'success');
      });
      backdrop.querySelector('#modal-close-btn').addEventListener('click', () => backdrop.remove());
      backdrop.addEventListener('click', event => {
        if (event.target === backdrop) backdrop.remove();
      });
    }

    async function saveToCloud() {
      if (state.bracketEditMode) {
        showToast('请先保存或取消签位编辑', 'error');
        return;
      }
      if (!state.groups) {
        showToast('请先生成分组', 'error');
        return;
      }
      const roster = readRoster(true);
      if (roster.errors.length) {
        showError(roster.errors);
        return;
      }

      const original = elements.saveBtn.textContent;
      elements.saveBtn.disabled = true;
      elements.saveBtn.textContent = '保存中...';
      try {
        const canOverwrite = state.shareId && isOwner(state.shareId);
        const id = canOverwrite ? state.shareId : Share.generateShortId();
        const payload = await Share.uploadToKVWithRetry(id, currentPayload(), {
          keyPrefix,
          maxRetries: 3,
          onAttempt: (attempt, total) => {
            if (attempt > 1) elements.saveBtn.textContent = `重试中 (${attempt}/${total})...`;
          },
        });
        state.shareId = id;
        state.latestRemoteUpdatedAt = payload.updatedAt;
        state.canEditTournament = true;
        markOwner(id);
        refreshEditControls();
        Share.updateAddressBar({ id, data: currentPayload() });
        elements.copyLinkBtn.hidden = false;
        renderResult();
        const url = buildCurrentUrl();
        await copyText(url);
        openShareModal(url, canOverwrite ? '签表已更新' : '签表已保存');
        showToast('已保存并复制分享链接', 'success');
      } catch (error) {
        console.error(error);
        showToast(`保存失败：${error.message || error}`, 'error');
      } finally {
        elements.saveBtn.disabled = false;
        elements.saveBtn.textContent = original;
      }
    }

    async function loadInitialData() {
      renderEntryInputs(state.entries);
      syncFormatControls();
      updateConfigSummary();
      refreshEditControls();
      renderResult();

      const { id, d } = Share.parseHash();
      state.shareId = id || null;
      let remote = null;
      let snapshot = null;
      if (d) snapshot = Share.decompressData(d);

      if (state.shareId) {
        try {
          remote = await Share.fetchFromKV(state.shareId, { keyPrefix });
        } catch (error) {
          console.warn('KV 读取失败，尝试使用 URL 快照', error);
          showToast('云端读取失败，已尝试加载链接快照', 'info');
        }
      }

      if (remote || snapshot) {
        const remoteTime = remote && remote.updatedAt ? new Date(remote.updatedAt).getTime() : 0;
        const snapshotTime = snapshot && snapshot.updatedAt ? new Date(snapshot.updatedAt).getTime() : 0;
        const payload = remoteTime >= snapshotTime ? remote : snapshot;
        state.canEditTournament = !(state.shareId && !isOwner(state.shareId));
        applyPayload(payload);
        if (state.shareId) elements.copyLinkBtn.hidden = false;
        if (state.shareId && !isOwner(state.shareId)) {
          Share.markTournamentAsViewed(state.shareId, { name: payload.name || '羽毛球比赛分组' });
        } else if (state.shareId) {
          Share.touchTournamentRecord(state.shareId);
        }
        return;
      }

      try {
        const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
        if (draft) applyPayload(draft);
      } catch (_) {
        // Ignore malformed local drafts.
      }
    }

    elements.formatButtons.forEach(button => {
      button.addEventListener('click', () => applyFormat(button.dataset.format));
    });

    elements.entryCount.addEventListener('change', applyEntryCount);
    elements.groupCount.addEventListener('change', applyGroupConfig);
    elements.qualifierCount.addEventListener('change', applyGroupConfig);
    elements.candidateCount.addEventListener('change', () => {
      state.config.candidateCount = clampInt(elements.candidateCount.value, 500, 50, 2000);
      elements.candidateCount.value = String(state.config.candidateCount);
      persistDraft();
    });
    elements.handicapEnabled.addEventListener('change', applyHandicapConfig);
    elements.handicapPerFemale.addEventListener('change', applyHandicapConfig);
    elements.handicapMax.addEventListener('change', applyHandicapConfig);
    [elements.entryCount, elements.groupCount, elements.qualifierCount].forEach(input => {
      input.addEventListener('input', updateConfigSummary);
    });

    elements.teamsTable.addEventListener('input', event => {
      if (event.target.matches('input[data-field="level"]')) refreshEntryTotals();
      persistDraft();
    });
    elements.teamsTable.addEventListener('change', () => {
      if (state.groups) {
        clearGeneratedState();
        showToast('参赛名单已修改，请重新生成分组与签表', 'info');
      }
      persistDraft();
    });

    elements.resultPanel.addEventListener('change', event => {
      const input = event.target.closest('input[data-score-side]');
      if (!input) return;
      if (input.closest('.bracket-match')) updateKnockoutScore(input);
      else updateGroupScore(input);
    });

    elements.resultPanel.addEventListener('click', event => {
      const editButton = event.target.closest('.edit-bracket-btn');
      if (editButton) {
        beginBracketEdit();
        return;
      }
      const cancelEditButton = event.target.closest('.bracket-cancel-edit-btn');
      if (cancelEditButton) {
        cancelBracketEdit();
        return;
      }
      const saveEditButton = event.target.closest('.bracket-save-edit-btn');
      if (saveEditButton) {
        saveBracketEdit();
        return;
      }
      const groupItem = event.target.closest('.group-member-list li.is-group-swappable');
      if (state.bracketEditMode && groupItem) {
        const nextItem = {
          groupName: groupItem.dataset.editGroup,
          entryId: groupItem.dataset.editEntryId,
        };
        if (!state.groupSelectedItem) {
          state.groupSelectedItem = nextItem;
          state.bracketSelectedSlot = null;
          renderResult();
        } else {
          swapGroupEditEntries(state.groupSelectedItem, nextItem);
        }
        return;
      }
      const slot = event.target.closest('.bracket-side.is-swappable');
      if (state.bracketEditMode && slot) {
        const nextSlot = { matchId: slot.dataset.slotMatchId, side: slot.dataset.slotSide };
        if (!state.bracketSelectedSlot) {
          state.bracketSelectedSlot = nextSlot;
          state.groupSelectedItem = null;
          renderResult();
        } else {
          swapBracketEditSlots(state.bracketSelectedSlot, nextSlot);
        }
        return;
      }
      const confirmButton = event.target.closest('.confirm-ranking-btn');
      if (confirmButton) {
        confirmGroup(confirmButton.dataset.group);
        return;
      }
      const unlockButton = event.target.closest('.unlock-ranking-btn');
      if (unlockButton) unlockGroup(unlockButton.dataset.group);
    });

    elements.resultPanel.addEventListener('keydown', event => {
      if (!state.bracketEditMode || !['Enter', ' '].includes(event.key)) return;
      const groupItem = event.target.closest('.group-member-list li.is-group-swappable');
      if (groupItem) {
        event.preventDefault();
        const nextItem = {
          groupName: groupItem.dataset.editGroup,
          entryId: groupItem.dataset.editEntryId,
        };
        if (!state.groupSelectedItem) {
          state.groupSelectedItem = nextItem;
          state.bracketSelectedSlot = null;
          renderResult();
        } else {
          swapGroupEditEntries(state.groupSelectedItem, nextItem);
        }
        return;
      }
      const slot = event.target.closest('.bracket-side.is-swappable');
      if (!slot) return;
      event.preventDefault();
      const nextSlot = { matchId: slot.dataset.slotMatchId, side: slot.dataset.slotSide };
      if (!state.bracketSelectedSlot) {
        state.bracketSelectedSlot = nextSlot;
        state.groupSelectedItem = null;
        renderResult();
      } else {
        swapBracketEditSlots(state.bracketSelectedSlot, nextSlot);
      }
    });

    elements.resultPanel.addEventListener('dragstart', event => {
      if (!state.bracketEditMode) return;
      const groupItem = event.target.closest('.group-member-list li.is-group-swappable');
      if (groupItem) {
        state.groupDragItem = {
          groupName: groupItem.dataset.editGroup,
          entryId: groupItem.dataset.editEntryId,
        };
        groupItem.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', JSON.stringify(state.groupDragItem));
        }
        return;
      }
      const slot = event.target.closest('.bracket-side.is-swappable');
      if (!slot) return;
      state.bracketDragSlot = {
        matchId: slot.dataset.slotMatchId,
        side: slot.dataset.slotSide,
      };
      slot.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', JSON.stringify(state.bracketDragSlot));
      }
    });

    elements.resultPanel.addEventListener('dragover', event => {
      if (!state.bracketEditMode) return;
      if (state.groupDragItem) {
        const groupItem = event.target.closest('.group-member-list li.is-group-swappable');
        if (!groupItem) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        elements.resultPanel.querySelectorAll('.group-member-list li.is-drop-target').forEach(item => {
          if (item !== groupItem) item.classList.remove('is-drop-target');
        });
        groupItem.classList.add('is-drop-target');
        return;
      }
      if (!state.bracketDragSlot) return;
      const slot = event.target.closest('.bracket-side.is-swappable');
      if (!slot) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      elements.resultPanel.querySelectorAll('.bracket-side.is-drop-target').forEach(item => {
        if (item !== slot) item.classList.remove('is-drop-target');
      });
      slot.classList.add('is-drop-target');
    });

    elements.resultPanel.addEventListener('dragleave', event => {
      const groupItem = event.target.closest('.group-member-list li.is-drop-target');
      if (groupItem && !groupItem.contains(event.relatedTarget)) groupItem.classList.remove('is-drop-target');
      const slot = event.target.closest('.bracket-side.is-drop-target');
      if (slot && !slot.contains(event.relatedTarget)) slot.classList.remove('is-drop-target');
    });

    elements.resultPanel.addEventListener('drop', event => {
      if (!state.bracketEditMode) return;
      const groupItem = event.target.closest('.group-member-list li.is-group-swappable');
      if (groupItem && state.groupDragItem) {
        event.preventDefault();
        swapGroupEditEntries(state.groupDragItem, {
          groupName: groupItem.dataset.editGroup,
          entryId: groupItem.dataset.editEntryId,
        });
        return;
      }
      const slot = event.target.closest('.bracket-side.is-swappable');
      if (!slot) return;
      event.preventDefault();
      const targetSlot = { matchId: slot.dataset.slotMatchId, side: slot.dataset.slotSide };
      const sourceSlot = state.bracketDragSlot;
      if (sourceSlot) swapBracketEditSlots(sourceSlot, targetSlot);
    });

    elements.resultPanel.addEventListener('dragend', () => {
      elements.resultPanel.querySelectorAll('.bracket-side.is-dragging, .bracket-side.is-drop-target, .group-member-list li.is-dragging, .group-member-list li.is-drop-target')
        .forEach(element => element.classList.remove('is-dragging', 'is-drop-target'));
      state.bracketDragSlot = null;
      state.groupDragItem = null;
    });

    elements.resultPanel.addEventListener('toggle', event => {
      const groupDetail = event.target.closest('details[data-group-detail]');
      if (groupDetail) {
        if (groupDetail.open) state.openGroups.add(groupDetail.dataset.groupDetail);
        else state.openGroups.delete(groupDetail.dataset.groupDetail);
      }
      if (event.target.closest('.series-editor')) {
        window.requestAnimationFrame(drawBracketConnectors);
      }
    }, true);

    elements.generateBtn.addEventListener('click', generateTournament);
    elements.regenerateBtn.addEventListener('click', generateTournament);
    elements.clearBtn.addEventListener('click', () => {
      state.shareId = null;
      state.canEditTournament = true;
      state.rosterDrafts = { singles: null, doubles: null };
      state.entries = createDefaultEntries(state.config.entryCount, state.config.format);
      state.groups = null;
      state.metrics = null;
      state.generatedAt = null;
      state.groupMatches = {};
      state.rankingLocks = {};
      state.knockout = null;
      state.knockoutProvisional = false;
      state.bracketPlacement = null;
      state.bracketEditMode = false;
      state.bracketEditDraft = null;
      state.bracketEditDirty = false;
      state.bracketDragSlot = null;
      state.bracketSelectedSlot = null;
      state.groupEditDraft = null;
      state.groupDragItem = null;
      state.groupSelectedItem = null;
      elements.name.value = '';
      renderEntryInputs(state.entries);
      refreshEditControls();
      showError([]);
      localStorage.removeItem(DRAFT_KEY);
      history.replaceState(null, '', location.pathname + location.search);
      elements.copyLinkBtn.hidden = true;
      renderResult();
    });

    elements.saveBtn.addEventListener('click', saveToCloud);
    elements.exportImageBtn.addEventListener('click', saveBracketImage);
    elements.copyLinkBtn.addEventListener('click', async () => {
      await copyText(buildCurrentUrl());
      showToast('当前链接已复制', 'success');
    });
    elements.name.addEventListener('input', () => {
      const sheetTitle = elements.resultPanel.querySelector('#sheet-title');
      if (sheetTitle) sheetTitle.textContent = elements.name.value.trim() || '羽毛球比赛签表';
      persistDraft();
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(drawBracketConnectors, 120);
    });

    await loadInitialData();
  });
})();
