(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TournamentCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const GROUP_LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const RANKING_RULE_LABEL = '排序：胜场 > 净胜分 > 总得分 > 相互胜负 > 手动裁定';
  const RULES_VERSION = 3;

  function toNumber(value) {
    const num = Number(value);
    return Number.isInteger(num) ? num : NaN;
  }

  function clampInteger(value, fallback, min, max) {
    const parsed = toNumber(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  }

  function shuffle(values) {
    const list = values.slice();
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  function validateSingleScore(score) {
    if (!score) return { valid: false, message: '请输入比分' };
    const team1 = toNumber(score.team1);
    const team2 = toNumber(score.team2);
    if (!Number.isFinite(team1) || !Number.isFinite(team2)) return { valid: false, message: '比分必须是整数' };
    if (team1 < 0 || team2 < 0) return { valid: false, message: '比分不能为负数' };
    if (team1 > 30 || team2 > 30) return { valid: false, message: '单局最高 30 分' };
    if (team1 === team2) return { valid: false, message: '比分不能相同' };
    const winner = Math.max(team1, team2);
    const loser = Math.min(team1, team2);
    if (winner < 21) return { valid: false, message: '胜方至少 21 分' };
    if (winner < 30 && winner - loser < 2) return { valid: false, message: '20 平后需领先 2 分' };
    return { valid: true, message: '' };
  }

  function generateMatchesForGroup(groupName, entries) {
    const list = Array.isArray(entries) ? entries : [];
    const matches = [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        matches.push({
          id: `${groupName}-${i + 1}-${j + 1}`,
          group: groupName,
          team1Id: list[i].id,
          team2Id: list[j].id,
          score: null,
        });
      }
    }
    return matches;
  }

  function generateGroupMatches(groups) {
    const result = {};
    Object.keys(groups || {}).forEach(groupName => {
      result[groupName] = generateMatchesForGroup(groupName, groups[groupName]);
    });
    return result;
  }

  function groupTotal(entries) {
    return (entries || []).reduce((sum, entry) => sum + (Number(entry.totalLevel) || 0), 0);
  }

  function scoreGroupCandidate(groups, groupNames) {
    const totals = groupNames.map(name => groupTotal(groups[name]));
    const maxTotal = Math.max(...totals);
    const minTotal = Math.min(...totals);
    const average = totals.reduce((sum, value) => sum + value, 0) / Math.max(1, totals.length);
    const totalDeviation = totals.reduce((sum, value) => sum + Math.abs(value - average), 0);
    const maxSize = Math.max(...groupNames.map(name => groups[name].length));
    let slotDeviation = 0;

    for (let slot = 0; slot < maxSize; slot++) {
      const level = groupNames
        .map(name => groups[name][slot])
        .filter(Boolean)
        .map(entry => Number(entry.totalLevel) || 0)
        .sort((a, b) => b - a);
      if (!level.length) continue;
      const slotAverage = level.reduce((sum, value) => sum + value, 0) / level.length;
      slotDeviation += level.reduce((sum, value) => sum + Math.abs(value - slotAverage), 0);
    }

    const totalDiff = maxTotal - minTotal;
    const groupTotals = Object.fromEntries(groupNames.map((name, index) => [name, totals[index]]));
    const groupSizes = Object.fromEntries(groupNames.map(name => [name, groups[name].length]));
    const metrics = {
      score: totalDiff * 1000 + totalDeviation * 100 + slotDeviation,
      totalDiff,
      maxTotalDiff: totalDiff,
      distributionDiff: totalDeviation,
      maxSlotDiff: slotDeviation,
      groupTotals,
      groupSizes,
    };
    if (groupNames.includes('A')) metrics.totalA = groupTotals.A;
    if (groupNames.includes('B')) metrics.totalB = groupTotals.B;
    return metrics;
  }

  /**
   * Distributes ranked entries into evenly sized groups. Each strength tier is
   * shuffled, so results remain random while avoiding a strong-player pile-up.
   */
  function generateBalancedGroups(entries, options) {
    const config = options || {};
    const groupCount = clampInteger(config.groupCount, 2, 2, GROUP_LABELS.length);
    const tries = clampInteger(config.tries, 500, 1, 5000);
    const list = Array.isArray(entries) ? entries : [];
    if (list.length < groupCount * 2) {
      throw new Error(`至少需要 ${groupCount * 2} 个参赛项才能分为 ${groupCount} 组`);
    }

    const groupNames = GROUP_LABELS.slice(0, groupCount);
    const baseSize = Math.floor(list.length / groupCount);
    const extraCount = list.length % groupCount;
    let best = null;

    for (let attempt = 0; attempt < tries; attempt++) {
      const groups = Object.fromEntries(groupNames.map(name => [name, []]));
      const capacities = Object.fromEntries(groupNames.map(name => [name, baseSize]));
      const runningTotals = Object.fromEntries(groupNames.map(name => [name, 0]));
      shuffle(groupNames).slice(0, extraCount).forEach(name => {
        capacities[name] += 1;
      });

      const ranked = list
        .map(entry => ({ entry, tie: Math.random() }))
        .sort((a, b) => ((Number(b.entry.totalLevel) || 0) - (Number(a.entry.totalLevel) || 0)) || (a.tie - b.tie))
        .map(item => item.entry);

      for (let index = 0; index < ranked.length; index += groupCount) {
        const tier = ranked.slice(index, index + groupCount);
        const available = shuffle(groupNames.filter(name => groups[name].length < capacities[name]))
          .sort((a, b) => runningTotals[a] - runningTotals[b]);
        tier.forEach((entry, offset) => {
          const groupName = available[offset];
          groups[groupName].push(entry);
          runningTotals[groupName] += Number(entry.totalLevel) || 0;
        });
      }

      groupNames.forEach(name => {
        groups[name].sort((a, b) => (b.totalLevel - a.totalLevel) || String(a.id).localeCompare(String(b.id)));
      });

      const metrics = scoreGroupCandidate(groups, groupNames);
      if (!best || metrics.score < best.metrics.score) {
        best = { groups, metrics };
      }
    }

    const groups = {};
    groupNames.forEach(name => {
      groups[name] = best.groups[name];
    });
    return { groups, metrics: best.metrics };
  }

  function findHeadToHeadWinner(teamAId, teamBId, matches) {
    const match = (matches || []).find(item =>
      (item.team1Id === teamAId && item.team2Id === teamBId) ||
      (item.team1Id === teamBId && item.team2Id === teamAId)
    );
    if (!match || !validateSingleScore(match.score).valid) return null;
    const team1Won = Number(match.score.team1) > Number(match.score.team2);
    return team1Won ? match.team1Id : match.team2Id;
  }

  function computeStandings(groupName, teams, matches) {
    const groupOrder = new Map((teams || []).map((team, index) => [team.id, index]));
    const rows = new Map((teams || []).map((team, index) => [team.id, {
      group: groupName,
      teamId: team.id,
      team,
      groupOrder: index,
      played: 0,
      wins: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      rank: index + 1,
      needsManualDecision: false,
    }]));

    (matches || []).forEach(match => {
      if (!validateSingleScore(match.score).valid) return;
      const row1 = rows.get(match.team1Id);
      const row2 = rows.get(match.team2Id);
      if (!row1 || !row2) return;
      const s1 = Number(match.score.team1);
      const s2 = Number(match.score.team2);
      row1.played += 1;
      row2.played += 1;
      row1.pointsFor += s1;
      row1.pointsAgainst += s2;
      row2.pointsFor += s2;
      row2.pointsAgainst += s1;
      if (s1 > s2) {
        row1.wins += 1;
        row2.losses += 1;
      } else {
        row2.wins += 1;
        row1.losses += 1;
      }
    });

    const sorted = Array.from(rows.values()).map(row => ({
      ...row,
      pointDiff: row.pointsFor - row.pointsAgainst,
    })).sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
      if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
      const h2h = findHeadToHeadWinner(a.teamId, b.teamId, matches);
      if (h2h === a.teamId) return -1;
      if (h2h === b.teamId) return 1;
      return (groupOrder.get(a.teamId) || 0) - (groupOrder.get(b.teamId) || 0);
    });

    for (let i = 0; i < sorted.length; i++) sorted[i].rank = i + 1;
    return markManualDecisionRows(sorted);
  }

  function sameAutomaticRankKey(a, b) {
    return a.wins === b.wins && a.pointDiff === b.pointDiff && a.pointsFor === b.pointsFor;
  }

  function markManualDecisionRows(rows) {
    return rows.map((row, index, all) => {
      const prev = all[index - 1];
      const next = all[index + 1];
      return {
        ...row,
        needsManualDecision: !!(
          (prev && prev.played > 0 && prev.played === row.played && sameAutomaticRankKey(prev, row))
          || (next && next.played > 0 && next.played === row.played && sameAutomaticRankKey(next, row))
        ),
      };
    });
  }

  function canConfirmGroup(standings, matches, qualifiersPerGroup) {
    const advanceCount = clampInteger(qualifiersPerGroup, 4, 1, 32);
    const allComplete = (matches || []).length > 0 && matches.every(match => validateSingleScore(match.score).valid);
    if (!allComplete) return { ok: false, message: '小组赛比分未录完' };
    const qualifiers = (standings || []).slice(0, advanceCount);
    if (qualifiers.some(row => row.needsManualDecision)) {
      return { ok: false, message: `前 ${advanceCount} 名存在同分同净胜分同总得分，需要手动裁定` };
    }
    return { ok: true, message: '' };
  }

  function createRankingLock(groupName, standings, qualifierCountOrNow, maybeNow) {
    const qualifierCount = Number.isFinite(Number(qualifierCountOrNow))
      ? clampInteger(qualifierCountOrNow, 4, 1, 32)
      : 4;
    const now = typeof qualifierCountOrNow === 'string'
      ? qualifierCountOrNow
      : (maybeNow || new Date().toISOString());
    return {
      confirmedAt: now,
      seeds: (standings || []).slice(0, qualifierCount).map((row, index) => ({
        seed: `${groupName}${index + 1}`,
        teamId: row.teamId,
      })),
    };
  }

  function createProvisionalRankingLocks(groupNames, qualifiersPerGroup, rankingLocks) {
    const advanceCount = clampInteger(qualifiersPerGroup, 2, 1, 32);
    return Object.fromEntries((groupNames || []).map(groupName => {
      const existing = (rankingLocks || {})[groupName];
      if (existing && Array.isArray(existing.seeds) && existing.seeds.length >= advanceCount) {
        return [groupName, {
          ...existing,
          seeds: existing.seeds.slice(0, advanceCount),
        }];
      }
      return [groupName, {
        confirmedAt: null,
        provisional: true,
        seeds: Array.from({ length: advanceCount }, (_, index) => {
          const seed = `${groupName}${index + 1}`;
          return {
            seed,
            teamId: `__seed__:${seed}`,
          };
        }),
      }];
    }));
  }

  function inferFormat(payload, teams) {
    if (payload && (payload.format === 'singles' || payload.format === 'doubles')) return payload.format;
    if (payload && payload.config && (payload.config.format === 'singles' || payload.config.format === 'doubles')) {
      return payload.config.format;
    }
    const players = (teams || []).find(team => Array.isArray(team.players));
    return players && players.players.length === 1 ? 'singles' : 'doubles';
  }

  function normalizedGroupNames(groups) {
    return Object.keys(groups || {}).sort((a, b) => {
      const ai = GROUP_LABELS.indexOf(a);
      const bi = GROUP_LABELS.indexOf(b);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });
  }

  function ensureTournamentState(payload) {
    const next = { ...(payload || {}) };
    const teams = Array.isArray(next.teams) ? next.teams : [];
    const groupNames = normalizedGroupNames(next.groups);
    const rulesVersion = Number(next.rulesVersion) || 1;
    const lockSeedCounts = groupNames
      .map(name => (((next.rankingLocks || {})[name] || {}).seeds || []).length)
      .filter(Boolean);
    const inferredQualifiers = lockSeedCounts.length
      ? Math.max(...lockSeedCounts)
      : (rulesVersion < RULES_VERSION ? 4 : 2);
    const configuredGroupCount = Number((next.config || {}).groupCount) || 2;
    const inferredGroupCount = groupNames.length || configuredGroupCount;
    const config = {
      format: inferFormat(next, teams),
      entryCount: teams.length || Number(next.entryCount) || 16,
      groupCount: inferredGroupCount,
      qualifiersPerGroup: Number((next.config || {}).qualifiersPerGroup) || inferredQualifiers,
      candidateCount: Number((next.config || {}).candidateCount) || Number(next.candidateCount) || 500,
    };

    next.config = { ...(next.config || {}), ...config };
    next.format = next.config.format;
    next.rulesVersion = RULES_VERSION;

    if (!next.groupMatches && next.groups) next.groupMatches = generateGroupMatches(next.groups);
    if (!next.groupMatches) next.groupMatches = {};
    if (!next.rankingLocks) next.rankingLocks = {};
    groupNames.forEach(name => {
      if (!(name in next.rankingLocks)) next.rankingLocks[name] = null;
    });
    if (!('knockout' in next)) next.knockout = null;

    if (next.knockout && !next.knockout.roundOrder && groupNames.length) {
      const locksReady = groupNames.every(name => next.rankingLocks[name]);
      if (locksReady) next.knockout = migrateLegacyKnockout(next.knockout, next.rankingLocks);
    }

    return next;
  }

  function nextPowerOfTwo(value) {
    let size = 1;
    while (size < value) size *= 2;
    return size;
  }

  function seedOrder(size) {
    let order = [1, 2];
    while (order.length < size) {
      const nextSize = order.length * 2;
      order = order.flatMap(seed => [seed, nextSize + 1 - seed]);
    }
    return order;
  }

  function roundKeyForParticipants(participantCount) {
    if (participantCount === 2) return 'final';
    if (participantCount === 4) return 'semifinals';
    if (participantCount === 8) return 'quarterfinals';
    return `roundOf${participantCount}`;
  }

  function roundLabelForMatches(matchCount) {
    const participantCount = matchCount * 2;
    if (participantCount === 2) return '决赛';
    if (participantCount === 4) return '半决赛';
    if (participantCount === 8) return '1/4 决赛';
    return `1/${participantCount / 2} 决赛`;
  }

  function roundShortLabelForMatches(matchCount) {
    const participantCount = matchCount * 2;
    return participantCount === 2 ? '决赛' : `${participantCount} 强`;
  }

  function matchPrefix(roundKey) {
    if (roundKey === 'final') return 'F';
    if (roundKey === 'semifinals') return 'SF';
    if (roundKey === 'quarterfinals') return 'QF';
    return roundKey.replace('roundOf', 'R');
  }

  function knockoutMatch(config) {
    return {
      id: config.id,
      label: config.label,
      roundKey: config.roundKey,
      bracketPosition: config.bracketPosition,
      source1: config.source1 || '',
      source2: config.source2 || '',
      source1MatchId: config.source1MatchId || null,
      source2MatchId: config.source2MatchId || null,
      source1Result: config.source1Result || 'winner',
      source2Result: config.source2Result || 'winner',
      team1Id: config.team1Id || null,
      team2Id: config.team2Id || null,
      scoreMode: config.scoreMode,
      score: null,
      games: null,
      winnerId: null,
      loserId: null,
      nextMatchId: config.nextMatchId || null,
      nextSlot: config.nextSlot || null,
      loserNextMatchId: config.loserNextMatchId || null,
      loserNextSlot: config.loserNextSlot || null,
      isBye: !!config.isBye,
    };
  }

  function seedsForGroup(rankingLocks, groupName, qualifierCount) {
    return (((rankingLocks || {})[groupName] || {}).seeds || [])
      .slice(0, qualifierCount)
      .map(seed => ({
        group: groupName,
        seed: seed.seed,
        teamId: seed.teamId,
        rank: Number(String(seed.seed).replace(groupName, '')) || 0,
      }));
  }

  function pairedFirstRoundSeeds(groupNames, rankingLocks, qualifierCount) {
    if (groupNames.length % 2 !== 0) return null;
    const groupSeeds = Object.fromEntries(groupNames.map(name => [
      name,
      seedsForGroup(rankingLocks, name, qualifierCount),
    ]));
    if (groupNames.some(name => groupSeeds[name].length !== qualifierCount)) return null;

    if (groupNames.length === 2 && qualifierCount === 4) {
      const [group1, group2] = groupNames;
      return [1, 2, 3, 4].flatMap(rank => {
        const reverseRank = qualifierCount + 1 - rank;
        return [[groupSeeds[group1][rank - 1], groupSeeds[group2][reverseRank - 1]]];
      });
    }

    const pairs = [];
    for (let groupIndex = 0; groupIndex < groupNames.length; groupIndex += 2) {
      const group1 = groupNames[groupIndex];
      const group2 = groupNames[groupIndex + 1];
      if (qualifierCount === 1) {
        pairs.push([groupSeeds[group1][0], groupSeeds[group2][0]]);
        continue;
      }
      if (qualifierCount === 2) {
        pairs.push([groupSeeds[group1][0], groupSeeds[group2][1]]);
        pairs.push([groupSeeds[group2][0], groupSeeds[group1][1]]);
        continue;
      }

      const firstHalf = Math.ceil(qualifierCount / 2);
      for (let rank = 1; rank <= firstHalf; rank++) {
        pairs.push([groupSeeds[group1][rank - 1], groupSeeds[group2][qualifierCount - rank]]);
      }
      for (let rank = 1; rank <= qualifierCount - firstHalf; rank++) {
        pairs.push([groupSeeds[group2][rank - 1], groupSeeds[group1][qualifierCount - rank]]);
      }
    }
    return pairs;
  }

  function fallbackFirstRoundSeeds(groupNames, rankingLocks, qualifierCount, bracketSize) {
    const ordered = [];
    const maxSeeds = Math.max(...groupNames.map(name => ((rankingLocks[name] || {}).seeds || []).length));
    for (let rank = 0; rank < maxSeeds; rank++) {
      groupNames.forEach(name => {
        const seed = (((rankingLocks[name] || {}).seeds || [])[rank]);
        if (seed) ordered.push({
          group: name,
          seed: seed.seed,
          teamId: seed.teamId,
          rank: rank + 1,
        });
      });
    }

    return seedOrder(bracketSize).map(seedNumber => {
      const seed = ordered[seedNumber - 1] || null;
      return seed;
    }).reduce((pairs, seed, index, slots) => {
      if (index % 2 === 0) pairs.push([seed, slots[index + 1] || null]);
      return pairs;
    }, []);
  }

  function firstRoundPairs(groupNames, rankingLocks, qualifierCount) {
    const total = groupNames.length * qualifierCount;
    const bracketSize = nextPowerOfTwo(Math.max(2, total));
    if (total === bracketSize) {
      const paired = pairedFirstRoundSeeds(groupNames, rankingLocks, qualifierCount);
      if (paired) return { bracketSize, pairs: paired };
    }
    return {
      bracketSize,
      pairs: fallbackFirstRoundSeeds(groupNames, rankingLocks, qualifierCount, bracketSize),
    };
  }

  function createKnockout(rankingLocks, now) {
    const groupNames = normalizedGroupNames(
      Object.fromEntries(Object.keys(rankingLocks || {}).map(name => [name, true]))
    );
    if (groupNames.length < 2) throw new Error('至少需要两个已完成排名的小组');
    const seedCounts = groupNames.map(name => (((rankingLocks[name] || {}).seeds || []).length));
    const qualifierCount = Math.min(...seedCounts);
    if (qualifierCount < 1) throw new Error('每个小组至少需要一名晋级选手');

    const { bracketSize, pairs } = firstRoundPairs(groupNames, rankingLocks, qualifierCount);
    const rounds = {};
    const roundOrder = [];
    let participantCount = bracketSize;
    const firstRoundKey = roundKeyForParticipants(participantCount);
    const firstRoundMatches = pairs.map((pair, index) => {
      const matchCount = pairs.length;
      return knockoutMatch({
        id: `${matchPrefix(firstRoundKey)}${index + 1}`,
        label: `${roundLabelForMatches(matchCount)} ${index + 1}`,
        roundKey: firstRoundKey,
        bracketPosition: index,
        team1Id: pair[0] && pair[0].teamId,
        team2Id: pair[1] && pair[1].teamId,
        scoreMode: 'single',
        isBye: !pair[0] !== !pair[1],
        source1: pair[0] && pair[0].seed,
        source2: pair[1] && pair[1].seed,
      });
    });
    rounds[firstRoundKey] = firstRoundMatches;
    roundOrder.push(firstRoundKey);
    let previousMatches = firstRoundMatches;

    while (participantCount > 2) {
      participantCount /= 2;
      const roundKey = roundKeyForParticipants(participantCount);
      const matchCount = participantCount / 2;
      const currentMatches = Array.from({ length: matchCount }, (_, index) => {
        const source1 = previousMatches[index * 2];
        const source2 = previousMatches[index * 2 + 1];
        return knockoutMatch({
          id: `${matchPrefix(roundKey)}${matchCount === 1 ? '' : index + 1}`,
          label: matchCount === 1 ? '决赛' : `${roundLabelForMatches(matchCount)} ${index + 1}`,
          roundKey,
          bracketPosition: index,
          source1: `${source1.id} 胜者`,
          source2: `${source2.id} 胜者`,
          source1MatchId: source1.id,
          source2MatchId: source2.id,
          scoreMode: roundKey === 'final' ? 'bestOfThree' : 'single',
        });
      });
      currentMatches.forEach((match, index) => {
        const source1 = previousMatches[index * 2];
        const source2 = previousMatches[index * 2 + 1];
        source1.nextMatchId = match.id;
        source1.nextSlot = 'team1';
        source2.nextMatchId = match.id;
        source2.nextSlot = 'team2';
      });
      rounds[roundKey] = currentMatches;
      roundOrder.push(roundKey);
      previousMatches = currentMatches;
    }

    const semifinalKey = roundOrder.find(key => rounds[key].length === 2 && key !== 'final');
    if (semifinalKey) {
      const semifinals = rounds[semifinalKey];
      const thirdPlace = knockoutMatch({
        id: 'TP',
        label: '季军赛',
        roundKey: 'thirdPlace',
        bracketPosition: 0,
        source1: `${semifinals[0].id} 负者`,
        source2: `${semifinals[1].id} 负者`,
        source1MatchId: semifinals[0].id,
        source2MatchId: semifinals[1].id,
        source1Result: 'loser',
        source2Result: 'loser',
        scoreMode: 'bestOfThree',
      });
      semifinals[0].loserNextMatchId = thirdPlace.id;
      semifinals[0].loserNextSlot = 'team1';
      semifinals[1].loserNextMatchId = thirdPlace.id;
      semifinals[1].loserNextSlot = 'team2';
      rounds.thirdPlace = [thirdPlace];
    }

    return recalculateKnockout({
      generatedAt: now || new Date().toISOString(),
      bracketSize,
      roundOrder,
      rounds,
    });
  }

  function cloneKnockout(knockout) {
    return JSON.parse(JSON.stringify(knockout));
  }

  function knockoutRoundKeys(knockout) {
    if (knockout && Array.isArray(knockout.roundOrder) && knockout.roundOrder.length) {
      return knockout.roundOrder.slice();
    }
    return ['roundOf16', 'quarterfinals', 'semifinals', 'final']
      .filter(key => knockout && knockout.rounds && Array.isArray(knockout.rounds[key]));
  }

  function allKnockoutMatches(knockout) {
    if (!knockout || !knockout.rounds) return [];
    const list = [];
    knockoutRoundKeys(knockout).forEach(key => {
      list.push(...(knockout.rounds[key] || []));
    });
    if (Array.isArray(knockout.rounds.thirdPlace)) list.push(...knockout.rounds.thirdPlace);
    return list;
  }

  function sideWinner(match, side) {
    return side === 'team1' ? match.team1Id : match.team2Id;
  }

  function sideLoser(match, side) {
    return side === 'team1' ? match.team2Id : match.team1Id;
  }

  function evaluateSingleMatch(match) {
    if (match.isBye) {
      if (match.team1Id && !match.team2Id) return { winnerId: match.team1Id, loserId: null };
      if (!match.team1Id && match.team2Id) return { winnerId: match.team2Id, loserId: null };
    }
    if (!match.team1Id || !match.team2Id || !validateSingleScore(match.score).valid) {
      return { winnerId: null, loserId: null };
    }
    const team1Won = Number(match.score.team1) > Number(match.score.team2);
    return {
      winnerId: team1Won ? match.team1Id : match.team2Id,
      loserId: team1Won ? match.team2Id : match.team1Id,
    };
  }

  function validateBestOfThree(games) {
    const list = (games || []).filter(game => game && (game.team1 !== '' || game.team2 !== ''));
    if (list.length === 0) return { valid: false, complete: false, winnerSide: null, message: '请输入比分' };
    let team1Wins = 0;
    let team2Wins = 0;
    for (const game of list.slice(0, 3)) {
      const validation = validateSingleScore(game);
      if (!validation.valid) return { valid: false, complete: false, winnerSide: null, message: validation.message };
      if (Number(game.team1) > Number(game.team2)) team1Wins += 1;
      else team2Wins += 1;
      if (team1Wins === 2) return { valid: true, complete: true, winnerSide: 'team1', message: '' };
      if (team2Wins === 2) return { valid: true, complete: true, winnerSide: 'team2', message: '' };
    }
    return { valid: true, complete: false, winnerSide: null, message: '' };
  }

  function evaluateBestOfThreeMatch(match) {
    if (!match.team1Id || !match.team2Id) return { winnerId: null, loserId: null };
    const validation = validateBestOfThree(match.games);
    if (!validation.valid || !validation.complete) return { winnerId: null, loserId: null };
    return {
      winnerId: sideWinner(match, validation.winnerSide),
      loserId: sideLoser(match, validation.winnerSide),
    };
  }

  function evaluateKnockoutMatch(match) {
    return match.scoreMode === 'bestOfThree'
      ? evaluateBestOfThreeMatch(match)
      : evaluateSingleMatch(match);
  }

  function resetMatchResult(match) {
    match.score = null;
    match.games = null;
    match.winnerId = null;
    match.loserId = null;
  }

  function sourceResult(match, source, resultType) {
    if (!match) return null;
    return resultType === 'loser' ? match.loserId : match.winnerId;
  }

  function processingRoundKeys(knockout) {
    const keys = knockoutRoundKeys(knockout);
    if (!Array.isArray(knockout.rounds.thirdPlace) || !knockout.rounds.thirdPlace.length) return keys;
    const finalIndex = keys.indexOf('final');
    if (finalIndex < 0) return [...keys, 'thirdPlace'];
    return [...keys.slice(0, finalIndex), 'thirdPlace', ...keys.slice(finalIndex)];
  }

  function recalculateKnockout(knockout) {
    const keys = knockoutRoundKeys(knockout);
    const firstKey = keys[0];
    const allMatches = allKnockoutMatches(knockout);
    const byId = new Map(allMatches.map(match => [match.id, match]));
    const previousTeams = new Map(allMatches.map(match => [
      match.id,
      { team1Id: match.team1Id, team2Id: match.team2Id },
    ]));

    processingRoundKeys(knockout).forEach(key => {
      const matches = (knockout.rounds && knockout.rounds[key]) || [];
      matches.forEach(match => {
        if (key !== firstKey) {
          const source1 = byId.get(match.source1MatchId);
          const source2 = byId.get(match.source2MatchId);
          const team1Id = sourceResult(source1, match.source1, match.source1Result);
          const team2Id = sourceResult(source2, match.source2, match.source2Result);
          const previous = previousTeams.get(match.id) || {};
          const changed = previous.team1Id !== team1Id || previous.team2Id !== team2Id;
          match.team1Id = team1Id;
          match.team2Id = team2Id;
          if (changed) resetMatchResult(match);
        }

        const result = evaluateKnockoutMatch(match);
        match.winnerId = result.winnerId;
        match.loserId = result.loserId;
      });
    });

    return knockout;
  }

  function migrateLegacyKnockout(legacy, rankingLocks) {
    if (!legacy || !rankingLocks) return legacy;
    const fresh = createKnockout(rankingLocks, legacy.generatedAt);
    const oldById = new Map();
    ['roundOf16', 'quarterfinals', 'semifinals', 'thirdPlace', 'final'].forEach(key => {
      ((legacy.rounds || {})[key] || []).forEach(match => oldById.set(match.id, match));
    });

    allKnockoutMatches(fresh).forEach(match => {
      const oldMatch = oldById.get(match.id);
      if (!oldMatch) return;
      const sameTeams = oldMatch.team1Id === match.team1Id && oldMatch.team2Id === match.team2Id;
      if (!sameTeams) return;
      match.score = oldMatch.score || null;
      match.games = oldMatch.games || null;
    });
    return recalculateKnockout(fresh);
  }

  function updateKnockoutMatch(knockout, matchId, scoreData) {
    const next = cloneKnockout(knockout);
    const match = allKnockoutMatches(next).find(item => item.id === matchId);
    if (!match) return next;
    if (!scoreData) {
      resetMatchResult(match);
    } else if (match.scoreMode === 'bestOfThree') {
      match.games = Array.isArray(scoreData.games) ? scoreData.games.slice(0, 3) : null;
      match.score = null;
    } else {
      match.score = scoreData.score || null;
      match.games = null;
    }
    return recalculateKnockout(next);
  }

  function swapKnockoutTeamSlots(knockout, sourceSlot, targetSlot) {
    const next = cloneKnockout(knockout);
    const sourceMatch = allKnockoutMatches(next).find(match => match.id === sourceSlot.matchId);
    const targetMatch = allKnockoutMatches(next).find(match => match.id === targetSlot.matchId);
    if (!sourceMatch || !targetMatch) return next;
    if (!['team1', 'team2'].includes(sourceSlot.side) || !['team1', 'team2'].includes(targetSlot.side)) {
      return next;
    }
    if (sourceMatch.id === targetMatch.id && sourceSlot.side === targetSlot.side) return next;
    if (sourceMatch.roundKey !== targetMatch.roundKey) return next;

    const sourceTeamKey = sourceSlot.side === 'team1' ? 'team1Id' : 'team2Id';
    const targetTeamKey = targetSlot.side === 'team1' ? 'team1Id' : 'team2Id';
    const sourceLabelKey = sourceSlot.side === 'team1' ? 'source1' : 'source2';
    const targetLabelKey = targetSlot.side === 'team1' ? 'source1' : 'source2';
    [sourceMatch[sourceTeamKey], targetMatch[targetTeamKey]] = [
      targetMatch[targetTeamKey],
      sourceMatch[sourceTeamKey],
    ];
    [sourceMatch[sourceLabelKey], targetMatch[targetLabelKey]] = [
      targetMatch[targetLabelKey],
      sourceMatch[sourceLabelKey],
    ];
    sourceMatch.isBye = !sourceMatch.team1Id !== !sourceMatch.team2Id;
    targetMatch.isBye = !targetMatch.team1Id !== !targetMatch.team2Id;

    allKnockoutMatches(next).forEach(resetMatchResult);
    return recalculateKnockout(next);
  }

  function getFirstRoundSeedPlacement(knockout) {
    if (!knockout || !knockout.rounds) return null;
    const firstRoundKey = knockoutRoundKeys(knockout)[0];
    const matches = knockout.rounds[firstRoundKey] || [];
    return matches.flatMap(match => [match.source1 || null, match.source2 || null]);
  }

  function applyFirstRoundSeedPlacement(knockout, placement, rankingLocks) {
    if (!knockout || !Array.isArray(placement)) return knockout;
    const next = cloneKnockout(knockout);
    const firstRoundKey = knockoutRoundKeys(next)[0];
    const matches = next.rounds[firstRoundKey] || [];
    if (placement.length !== matches.length * 2) return next;

    const teamBySeed = new Map();
    Object.values(rankingLocks || {}).forEach(lock => {
      (lock && lock.seeds ? lock.seeds : []).forEach(seed => {
        teamBySeed.set(seed.seed, seed.teamId);
      });
    });

    matches.forEach((match, index) => {
      const seed1 = placement[index * 2] || null;
      const seed2 = placement[index * 2 + 1] || null;
      match.source1 = seed1;
      match.source2 = seed2;
      match.team1Id = seed1 ? (teamBySeed.get(seed1) || null) : null;
      match.team2Id = seed2 ? (teamBySeed.get(seed2) || null) : null;
      match.isBye = !match.team1Id !== !match.team2Id;
    });

    allKnockoutMatches(next).forEach(resetMatchResult);
    return recalculateKnockout(next);
  }

  function getKnockoutRounds(knockout) {
    if (!knockout) return [];
    return knockoutRoundKeys(knockout).map((key, index) => {
      const matches = knockout.rounds[key] || [];
      return {
        key,
        sequence: index + 1,
        matches,
        label: roundLabelForMatches(matches.length),
        shortLabel: roundShortLabelForMatches(matches.length),
        participantCount: matches.length * 2,
      };
    });
  }

  return {
    GROUP_LABELS,
    RANKING_RULE_LABEL,
    RULES_VERSION,
    generateBalancedGroups,
    generateGroupMatches,
    ensureTournamentState,
    validateSingleScore,
    computeStandings,
    canConfirmGroup,
    createRankingLock,
    createProvisionalRankingLocks,
    createKnockout,
    getKnockoutRounds,
    allKnockoutMatches,
    validateBestOfThree,
    updateKnockoutMatch,
    swapKnockoutTeamSlots,
    getFirstRoundSeedPlacement,
    applyFirstRoundSeedPlacement,
    roundLabelForMatches,
  };
});
