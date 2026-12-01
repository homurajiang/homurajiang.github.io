const assert = require('assert');
const TournamentCore = require('../js/tournament-core.js');

function team(id, name, totalLevel = 10, femaleCount = 0) {
  return {
    id,
    displayName: name,
    totalLevel,
    femaleCount,
    players: [
      { name: `${name}A`, level: totalLevel / 2, gender: 'M' },
      { name: `${name}B`, level: totalLevel / 2, gender: femaleCount > 0 ? 'F' : 'M' },
    ],
  };
}

function groupsFixture() {
  return {
    A: [team('a1', 'A1'), team('a2', 'A2'), team('a3', 'A3'), team('a4', 'A4'), team('a5', 'A5'), team('a6', 'A6')],
    B: [team('b1', 'B1'), team('b2', 'B2'), team('b3', 'B3'), team('b4', 'B4'), team('b5', 'B5'), team('b6', 'B6')],
  };
}

function withScores(matches, scores) {
  return matches.map((match, index) => ({
    ...match,
    score: scores[index] || null,
  }));
}

function test(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}`);
    throw err;
  }
}

test('generates 15 deterministic matches per group', () => {
  const matches = TournamentCore.generateGroupMatches(groupsFixture());
  assert.strictEqual(matches.A.length, 15);
  assert.strictEqual(matches.B.length, 15);
  assert.deepStrictEqual(matches.A[0], { id: 'A-1-2', group: 'A', team1Id: 'a1', team2Id: 'a2', score: null });
  assert.deepStrictEqual(matches.A[14], { id: 'A-5-6', group: 'A', team1Id: 'a5', team2Id: 'a6', score: null });
});

test('validates badminton single-game scores', () => {
  assert.strictEqual(TournamentCore.validateSingleScore({ team1: 21, team2: 18 }).valid, true);
  assert.strictEqual(TournamentCore.validateSingleScore({ team1: 22, team2: 20 }).valid, true);
  assert.strictEqual(TournamentCore.validateSingleScore({ team1: 30, team2: 29 }).valid, true);
  assert.strictEqual(TournamentCore.validateSingleScore({ team1: 20, team2: 20 }).valid, false);
  assert.strictEqual(TournamentCore.validateSingleScore({ team1: 21, team2: 20 }).valid, false);
  assert.strictEqual(TournamentCore.validateSingleScore({ team1: 31, team2: 29 }).valid, false);
});

test('computes standings by wins, point differential, points for, and head-to-head', () => {
  const groups = groupsFixture();
  const matches = withScores(TournamentCore.generateGroupMatches(groups).A, [
    { team1: 21, team2: 10 },
    { team1: 21, team2: 11 },
    { team1: 21, team2: 12 },
    { team1: 21, team2: 13 },
    { team1: 21, team2: 14 },
    { team1: 21, team2: 18 },
    { team1: 21, team2: 19 },
    { team1: 21, team2: 17 },
    { team1: 21, team2: 16 },
    { team1: 21, team2: 15 },
    { team1: 21, team2: 16 },
    { team1: 21, team2: 17 },
    { team1: 21, team2: 19 },
    { team1: 21, team2: 20 },
    { team1: 21, team2: 18 },
  ]);
  const standings = TournamentCore.computeStandings('A', groups.A, matches);
  assert.deepStrictEqual(standings.slice(0, 4).map(row => row.teamId), ['a1', 'a2', 'a3', 'a4']);
  assert.strictEqual(standings[0].wins, 5);
  assert.strictEqual(standings[0].played, 5);
  assert.strictEqual(standings.find(row => row.teamId === 'a4').played, 4);
});

test('confirms ranking only after all matches have valid scores', () => {
  const groups = groupsFixture();
  const generated = TournamentCore.generateGroupMatches(groups).A;
  const incompleteStandings = TournamentCore.computeStandings('A', groups.A, generated);
  assert.strictEqual(TournamentCore.canConfirmGroup(incompleteStandings, generated).ok, false);
  const completeMatches = withScores(generated, [
    { team1: 21, team2: 10 },
    { team1: 21, team2: 11 },
    { team1: 21, team2: 12 },
    { team1: 21, team2: 13 },
    { team1: 21, team2: 14 },
    { team1: 21, team2: 18 },
    { team1: 21, team2: 19 },
    { team1: 21, team2: 17 },
    { team1: 21, team2: 16 },
    { team1: 21, team2: 15 },
    { team1: 21, team2: 16 },
    { team1: 21, team2: 17 },
    { team1: 21, team2: 19 },
    { team1: 22, team2: 20 },
    { team1: 21, team2: 18 },
  ]);
  const standings = TournamentCore.computeStandings('A', groups.A, completeMatches);
  assert.strictEqual(TournamentCore.canConfirmGroup(standings, completeMatches).ok, true);
  const lock = TournamentCore.createRankingLock('A', standings, '2026-06-23T00:00:00.000Z');
  assert.strictEqual(lock.confirmedAt, '2026-06-23T00:00:00.000Z');
  assert.deepStrictEqual(lock.seeds.map(seed => seed.seed), ['A1', 'A2', 'A3', 'A4']);
});

test('creates knockout bracket from locked A and B seeds', () => {
  const locks = {
    A: { confirmedAt: '2026-06-23T00:00:00.000Z', seeds: [
      { seed: 'A1', teamId: 'a1' }, { seed: 'A2', teamId: 'a2' }, { seed: 'A3', teamId: 'a3' }, { seed: 'A4', teamId: 'a4' },
    ] },
    B: { confirmedAt: '2026-06-23T00:00:00.000Z', seeds: [
      { seed: 'B1', teamId: 'b1' }, { seed: 'B2', teamId: 'b2' }, { seed: 'B3', teamId: 'b3' }, { seed: 'B4', teamId: 'b4' },
    ] },
  };
  const knockout = TournamentCore.createKnockout(locks, '2026-06-23T01:00:00.000Z');
  assert.strictEqual(knockout.generatedAt, '2026-06-23T01:00:00.000Z');
  assert.deepStrictEqual(knockout.rounds.quarterfinals.map(match => [match.id, match.team1Id, match.team2Id]), [
    ['QF1', 'a1', 'b4'],
    ['QF2', 'a2', 'b3'],
    ['QF3', 'a3', 'b2'],
    ['QF4', 'a4', 'b1'],
  ]);
});

test('advances knockout winners and semifinal losers', () => {
  const locks = {
    A: { confirmedAt: 'x', seeds: [{ seed: 'A1', teamId: 'a1' }, { seed: 'A2', teamId: 'a2' }, { seed: 'A3', teamId: 'a3' }, { seed: 'A4', teamId: 'a4' }] },
    B: { confirmedAt: 'x', seeds: [{ seed: 'B1', teamId: 'b1' }, { seed: 'B2', teamId: 'b2' }, { seed: 'B3', teamId: 'b3' }, { seed: 'B4', teamId: 'b4' }] },
  };
  let knockout = TournamentCore.createKnockout(locks, 'x');
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF1', { score: { team1: 21, team2: 10 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF2', { score: { team1: 21, team2: 11 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF3', { score: { team1: 12, team2: 21 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF4', { score: { team1: 15, team2: 21 } });
  assert.deepStrictEqual(knockout.rounds.semifinals.map(match => [match.team1Id, match.team2Id]), [['a1', 'a2'], ['b2', 'b1']]);

  knockout = TournamentCore.updateKnockoutMatch(knockout, 'SF1', { score: { team1: 21, team2: 19 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'SF2', { score: { team1: 18, team2: 21 } });
  assert.deepStrictEqual(knockout.rounds.final.map(match => [match.team1Id, match.team2Id]), [['a1', 'b1']]);
  assert.deepStrictEqual(knockout.rounds.thirdPlace.map(match => [match.team1Id, match.team2Id]), [['a2', 'b2']]);
});

test('validates best-of-three final scoring', () => {
  assert.deepStrictEqual(
    TournamentCore.validateBestOfThree([{ team1: 21, team2: 18 }, { team1: 19, team2: 21 }, { team1: 21, team2: 19 }]),
    { valid: true, complete: true, winnerSide: 'team1', message: '' }
  );
  assert.strictEqual(TournamentCore.validateBestOfThree([{ team1: 21, team2: 18 }]).complete, false);
  assert.strictEqual(TournamentCore.validateBestOfThree([{ team1: 21, team2: 20 }, { team1: 21, team2: 18 }]).valid, false);
});

function levelEntries(count, format = 'doubles') {
  return Array.from({ length: count }, (_, index) => {
    const id = `entry-${index + 1}`;
    const players = format === 'singles'
      ? [{ name: `选手${index + 1}`, level: index + 1, gender: 'M' }]
      : [
          { name: `选手${index + 1}A`, level: index + 1, gender: 'M' },
          { name: `选手${index + 1}B`, level: index + 1, gender: 'F' },
        ];
    return {
      id,
      displayName: `参赛项${index + 1}`,
      players,
      totalLevel: players.reduce((sum, player) => sum + player.level, 0),
      femaleCount: players.filter(player => player.gender === 'F').length,
    };
  });
}

function locksForGroups(groupNames, qualifiersPerGroup) {
  return Object.fromEntries(groupNames.map(group => [
    group,
    {
      confirmedAt: '2026-11-30T00:00:00.000Z',
      seeds: Array.from({ length: qualifiersPerGroup }, (_, index) => ({
        seed: `${group}${index + 1}`,
        teamId: `${group.toLowerCase()}${index + 1}`,
      })),
    },
  ]));
}

test('balances 16 entries across four groups', () => {
  const result = TournamentCore.generateBalancedGroups(levelEntries(16), {
    groupCount: 4,
    tries: 250,
  });
  assert.deepStrictEqual(Object.keys(result.groups), ['A', 'B', 'C', 'D']);
  assert.deepStrictEqual(Object.values(result.groups).map(group => group.length), [4, 4, 4, 4]);
  assert.strictEqual(result.metrics.maxTotalDiff, 0);
  assert.deepStrictEqual(result.metrics.groupSizes, { A: 4, B: 4, C: 4, D: 4 });
});

test('preserves singles format and configured qualifier count when normalizing state', () => {
  const payload = {
    teams: levelEntries(16, 'singles'),
    groups: {
      A: levelEntries(4, 'singles'),
      B: levelEntries(4, 'singles'),
      C: levelEntries(4, 'singles'),
      D: levelEntries(4, 'singles'),
    },
    config: {
      format: 'singles',
      entryCount: 16,
      groupCount: 4,
      qualifiersPerGroup: 2,
      candidateCount: 500,
    },
    rulesVersion: 3,
  };
  const normalized = TournamentCore.ensureTournamentState(payload);
  assert.strictEqual(normalized.format, 'singles');
  assert.strictEqual(normalized.config.qualifiersPerGroup, 2);
  assert.deepStrictEqual(Object.keys(normalized.groupMatches), ['A', 'B', 'C', 'D']);
});

test('migrates legacy two-group tournaments to the flexible state model', () => {
  const groups = groupsFixture();
  const normalized = TournamentCore.ensureTournamentState({
    teams: [...groups.A, ...groups.B],
    groups,
    rulesVersion: 2,
  });
  assert.strictEqual(normalized.format, 'doubles');
  assert.deepStrictEqual(normalized.config, {
    format: 'doubles',
    entryCount: 12,
    groupCount: 2,
    qualifiersPerGroup: 4,
    candidateCount: 500,
  });
  assert.strictEqual(normalized.groupMatches.A.length, 15);
  assert.strictEqual(normalized.groupMatches.B.length, 15);
});

test('creates an eight-player knockout from four groups with two qualifiers each', () => {
  const locks = locksForGroups(['A', 'B', 'C', 'D'], 2);
  const knockout = TournamentCore.createKnockout(locks, '2026-11-30T01:00:00.000Z');
  assert.strictEqual(knockout.bracketSize, 8);
  assert.deepStrictEqual(knockout.roundOrder, ['quarterfinals', 'semifinals', 'final']);
  assert.deepStrictEqual(knockout.rounds.quarterfinals.map(match => [match.team1Id, match.team2Id]), [
    ['a1', 'b2'],
    ['b1', 'a2'],
    ['c1', 'd2'],
    ['d1', 'c2'],
  ]);
  assert.strictEqual(TournamentCore.getKnockoutRounds(knockout).length, 3);
});

test('pre-arranges knockout seed placeholders before group rankings are confirmed', () => {
  const locks = TournamentCore.createProvisionalRankingLocks(['A', 'B', 'C', 'D'], 2, {});
  const knockout = TournamentCore.createKnockout(locks, 'x');
  assert.deepStrictEqual(knockout.rounds.quarterfinals.map(match => [match.team1Id, match.team2Id]), [
    ['__seed__:A1', '__seed__:B2'],
    ['__seed__:B1', '__seed__:A2'],
    ['__seed__:C1', '__seed__:D2'],
    ['__seed__:D1', '__seed__:C2'],
  ]);
});

test('advances winners through a configurable four-group bracket', () => {
  let knockout = TournamentCore.createKnockout(locksForGroups(['A', 'B', 'C', 'D'], 2), 'x');
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF1', { score: { team1: 21, team2: 10 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF2', { score: { team1: 18, team2: 21 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF3', { score: { team1: 21, team2: 15 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF4', { score: { team1: 16, team2: 21 } });
  assert.deepStrictEqual(knockout.rounds.semifinals.map(match => [match.team1Id, match.team2Id]), [
    ['a1', 'a2'],
    ['c1', 'c2'],
  ]);

  knockout = TournamentCore.updateKnockoutMatch(knockout, 'SF1', { score: { team1: 21, team2: 11 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'SF2', { score: { team1: 17, team2: 21 } });
  assert.deepStrictEqual(knockout.rounds.final[0].team1Id, 'a1');
  assert.deepStrictEqual(knockout.rounds.final[0].team2Id, 'c2');
  assert.deepStrictEqual(knockout.rounds.thirdPlace[0].team1Id, 'a2');
  assert.deepStrictEqual(knockout.rounds.thirdPlace[0].team2Id, 'c1');
});

test('swaps first-round slots and clears stale knockout results', () => {
  let knockout = TournamentCore.createKnockout(locksForGroups(['A', 'B', 'C', 'D'], 2), 'x');
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF1', { score: { team1: 21, team2: 10 } });
  knockout = TournamentCore.updateKnockoutMatch(knockout, 'QF2', { score: { team1: 21, team2: 12 } });
  assert.strictEqual(knockout.rounds.semifinals[0].team1Id, 'a1');
  assert.strictEqual(knockout.rounds.semifinals[0].team2Id, 'b1');

  knockout = TournamentCore.swapKnockoutTeamSlots(
    knockout,
    { matchId: 'QF1', side: 'team1' },
    { matchId: 'QF2', side: 'team1' }
  );
  assert.strictEqual(knockout.rounds.quarterfinals[0].team1Id, 'b1');
  assert.strictEqual(knockout.rounds.quarterfinals[1].team1Id, 'a1');
  assert.strictEqual(knockout.rounds.quarterfinals[0].score, null);
  assert.strictEqual(knockout.rounds.quarterfinals[1].score, null);
  assert.strictEqual(knockout.rounds.semifinals[0].team1Id, null);
  assert.strictEqual(knockout.rounds.semifinals[0].team2Id, null);
});

test('reapplies saved seed placement after real group rankings are locked', () => {
  const provisionalLocks = TournamentCore.createProvisionalRankingLocks(['A', 'B', 'C', 'D'], 2, {});
  let provisional = TournamentCore.createKnockout(provisionalLocks, 'x');
  provisional = TournamentCore.swapKnockoutTeamSlots(
    provisional,
    { matchId: 'QF1', side: 'team1' },
    { matchId: 'QF2', side: 'team1' }
  );
  const placement = TournamentCore.getFirstRoundSeedPlacement(provisional);
  assert.deepStrictEqual(placement.slice(0, 4), ['B1', 'B2', 'A1', 'A2']);

  const realLocks = locksForGroups(['A', 'B', 'C', 'D'], 2);
  const realBracket = TournamentCore.applyFirstRoundSeedPlacement(
    TournamentCore.createKnockout(realLocks, 'x'),
    placement,
    realLocks
  );
  assert.deepStrictEqual(realBracket.rounds.quarterfinals.slice(0, 2).map(match => [
    match.team1Id,
    match.team2Id,
  ]), [
    ['b1', 'b2'],
    ['a1', 'a2'],
  ]);
});

test('supports a larger sixteen-player knockout and automatic byes', () => {
  const sixteen = TournamentCore.createKnockout(locksForGroups(['A', 'B', 'C', 'D'], 4), 'x');
  assert.strictEqual(sixteen.bracketSize, 16);
  assert.deepStrictEqual(sixteen.roundOrder, ['roundOf16', 'quarterfinals', 'semifinals', 'final']);

  const threeGroups = TournamentCore.createKnockout(locksForGroups(['A', 'B', 'C'], 1), 'x');
  assert.strictEqual(threeGroups.bracketSize, 4);
  const bye = threeGroups.rounds.semifinals.find(match => match.isBye);
  assert.ok(bye);
  assert.ok(bye.winnerId);
});
