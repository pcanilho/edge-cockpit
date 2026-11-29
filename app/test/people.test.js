import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLine } from '../ui/lib/gamelog.js';
import { peopleOf, merge, listOf, howText, lastText, nextMark, meet } from '../ui/lib/people.js';

const ME = '<2026-11-20T19:00:00.000Z> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 2 - geid 201990709919 - accountId 3 - name Argoneth - state STATE_CURRENT [Team_GameServices][Login]';
const JOIN = '<2026-11-20T19:00:05.000Z> [Notice] <Join PU> address[10.0.0.1] port[64090] shard[pub_euw1b_13165946_031] locationId[1] [Team_GameServices][GameRules]';
const at = (t, rest) => `<2026-11-20T${t}.000Z> ${rest}`;

test('the crew channel names the ship owner', () => {
  const ev = parseLine(at('19:01:00', `[Notice] <SHUDEvent_OnNotification> Added notification "You have joined channel 'Drake Cutlass Black : NovaRider'." [4] to queue.`));
  assert.equal(ev.owner, 'NovaRider');
  assert.equal(ev.ship, 'DRAK_Cutlass_Black');
});

test('collects party members, ship owners and who downed you, never NPCs or you', () => {
  const lines = [ME, JOIN,
    at('19:01:00', `[Notice] <SHUDEvent_OnNotification> Added notification "You have joined channel 'Drake Cutlass Black : NovaRider'." [4] to queue.`),
    at('19:01:30', `[Notice] <SHUDEvent_OnNotification> Added notification "You have joined channel 'Aegis Sabre Firebird : Argoneth'." [4] to queue.`),
    at('19:02:00', '[Notice] <SHUDEvent_OnNotification> Added notification "Party NovaRider connected.: " [5] to queue.'),
    at('19:03:00', '[Notice] <SHUDEvent_OnNotification> Added notification "Wingman7 Party Invite Received: Accept Invitation?: " [6] to queue.'),
    at('19:04:00', "<Actor Death> CActor::Kill: 'PU_Pilot_Enemy_70' [7000] in zone 'space' killed by 'Argoneth' [201990709919] using 'AEGS_Sabre_Firebird_932943782879' [Class unknown] with damage type 'VehicleDestruction' from direction x: 0, y: 0, z: 0 [Team_ActorTech][Actor]"),
    at('19:05:00', "<Actor Death> CActor::Kill: 'Vexx_Hauler' [201000000001] in zone 'space' killed by 'Argoneth' [201990709919] using 'AEGS_Sabre_Firebird_932943782879' [Class unknown] with damage type 'VehicleDestruction' from direction x: 0, y: 0, z: 0 [Team_ActorTech][Actor]"),
    at('19:09:00', "<Actor Death> CActor::Kill: 'Argoneth' [201990709919] in zone 'space' killed by 'Kaboos_Raider' [201000000002] using 'KLWE_LaserRepeater_S3_4411' [Class unknown] with damage type 'Ballistic' from direction x: 0, y: 0, z: 0 [Team_ActorTech][Actor]"),
  ];
  const book = peopleOf(lines);
  assert.deepEqual(Object.keys(book).sort(), ['Kaboos_Raider', 'NovaRider', 'Vexx_Hauler', 'Wingman7']);
  assert.equal(howText(book.NovaRider), 'Party · Aboard their ship');
  assert.equal(lastText(book.NovaRider.last), 'Came online');
  assert.equal(howText(book.Kaboos_Raider), 'Downed you');
  assert.equal(lastText(book.Kaboos_Raider.last), 'Downed you with a Laser Repeater S3');
  assert.equal(howText(book.Vexx_Hauler), 'You downed them');
  assert.equal(listOf(book)[0].name, 'Kaboos_Raider');
  assert.deepEqual(book.Wingman7.sessions, ['2026-11-20T19:00:05.000Z']);
});

test('who wrecked your ship', () => {
  const lines = [ME, JOIN,
    at('19:01:00', `[Notice] <SHUDEvent_OnNotification> Added notification "You have joined channel 'Aegis Sabre Firebird : Argoneth'." [4] to queue.`),
    at('19:02:00', "<Vehicle Destruction> CVehicle::OnAdvanceDestroyLevel: Vehicle 'AEGS_Sabre_Firebird_932943782879' [932943782879] in zone 'space' driven by 'Argoneth' [201990709919] advanced from destroy level 0 to 2 caused by 'Kaboos_Raider' [201000000002] with 'Combat' [Team_VehicleFeatures][Vehicle]"),
  ];
  const book = peopleOf(lines);
  assert.deepEqual(Object.keys(book), ['Kaboos_Raider']);
  assert.equal(lastText(book.Kaboos_Raider.last, s => s.replace(/_/g, ' ')), 'Destroyed your AEGS Sabre Firebird');
});

test('books merge across logs; marks cycle', () => {
  const a = meet({}, [{ who: 'NovaRider', kind: 'party', what: 'online' }], '2026-11-18T10:00:00Z', 's1');
  const b = meet({}, [{ who: 'NovaRider', kind: 'aboard', ship: 'DRAK_Cutlass_Black' }], '2026-11-20T10:00:00Z', 's2');
  const m = merge(a, b).NovaRider;
  assert.deepEqual(m.kinds, { party: 1, aboard: 1 });
  assert.equal(m.last.kind, 'aboard');
  assert.deepEqual(m.sessions, ['s1', 's2']);
  assert.equal(nextMark(null), 'hostile');
  assert.equal(nextMark('hostile'), 'friendly');
  assert.equal(nextMark('friendly'), null);
});

test('the 4.10 fixture log names its players', () => {
  const lines = readFileSync(new URL('./fixtures/game-4.10.log', import.meta.url), 'utf8').split('\n');
  const book = peopleOf(lines);
  assert.ok(book.Kaboos_Raider);
  assert.ok(!Object.keys(book).some(n => /^PU_/.test(n) || n === 'Argoneth'));
});

test('other notices that name a player (sc-log-tracker formats)', () => {
  const n = (t, text) => at(t, `[Notice] <SHUDEvent_OnNotification> Added notification "${text}" [7] to queue. New queue size: 1 [Team_CoreGameplayFeatures][Missions][Comms]`);
  const lines = [ME, JOIN,
    n('19:01:00', "New Member Joined Wingman7 has joined channel 'Drake Cutlass Black : Argoneth'.: "),
    n('19:02:00', 'Friend Added NovaRider: '),
    n('19:03:00', 'Rook_77 Friend Request: '),
    n('19:04:00', 'Vexx_Hauler committed Assault against you: '),
    n('19:05:00', 'NovaRider has sent you: 25,000 aUEC: '),
    n('19:06:00', 'New Party Leader NovaRider is now party leader.: '),
    n('19:07:00', 'Rook_77 Friend Request: '),
  ];
  const book = peopleOf(lines);
  assert.equal(lastText(book.Wingman7.last, s => s), 'Joined the crew channel of the DRAK_Cutlass_Black');
  assert.equal(howText(book.NovaRider), 'Party · Friend · Money');
  assert.equal(lastText(book.NovaRider.last), 'Became party leader');
  assert.equal(lastText(book.Vexx_Hauler.last), 'Committed Assault against you');
  assert.equal(howText(book.Rook_77), 'Friend');
  assert.equal(lastText(book.Rook_77.last), 'Sent you a friend request');
});

test('NPC and ship names never count as players', () => {
  const lines = [ME, JOIN,
    at('19:01:00', "<Actor Death> CActor::Kill: 'Argoneth' [201990709919] in zone 'space' killed by 'PU_Human_Enemy_GroundCombat_NPC_ASD_soldier_6491691127623' [6491691127623] using 'BEHR_Rifle_8812' [Class unknown] with damage type 'Bullet' from direction x: 0, y: 0, z: 0 [Team_ActorTech][Actor]"),
    at('19:02:00', "<Actor Death> CActor::Kill: 'Argoneth' [201990709919] in zone 'space' killed by 'unknown' [0] using 'unknown' [Class unknown] with damage type 'Crash' from direction x: 0, y: 0, z: 0 [Team_ActorTech][Actor]"),
  ];
  assert.deepEqual(peopleOf(lines), {});
});

test('two-line notices as real 4.10 logs write them, joined', () => {
  // Wording from community parsers reading real logs (simonknittel/sam, voidput/sc-telemetry, Xharig/VerseKit).
  const n = (t, text) => at(t, `[Notice] <SHUDEvent_OnNotification> Added notification "${text}" [7] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`);
  const lines = [ME, JOIN,
    n('19:01:00', 'NovaRider Party Invite Received: Accept Invitation?: '),
    n('19:01:10', 'You have joined NovaRider: '),
    n('19:01:20', 'New Member Joined Wingman7 has joined the party.: '),
    n('19:01:30', 'Initiated by NovaRider Party Launching: Join Party In PU?: '),
    n('19:02:00', "New Member Joined Rook_77 has joined the channel 'Drake Cutlass Black : Argoneth'.: "),
    n('19:03:00', "Member Left Rook_77 has left the channel 'Drake Cutlass Black : Argoneth'.: "),
    n('19:04:00', 'Member Left Wingman7 has left the party.: '),
    n('19:05:00', 'Friend Added Vexx_Hauler: '),
    n('19:06:00', "Kaboos_Raider committed Negligent Homicide against you Press 'Accept' to report or the crime will be forgiven: "),
    n('19:07:00', 'NovaRider has sent you: 1,200,000 aUEC : '),
    n('19:08:00', 'You sent Vexx_Hauler: 7,500 aUEC : '),
    n('19:09:00', 'You have joined party: '),
    n('19:09:10', 'Member Left Some Display Name has left the party.: '),
  ];
  const book = peopleOf(lines);
  assert.deepEqual(Object.keys(book).sort(), ['Kaboos_Raider', 'NovaRider', 'Rook_77', 'Vexx_Hauler', 'Wingman7']);
  assert.equal(book.NovaRider.kinds.party, 3);
  assert.equal(lastText(book.NovaRider.last), 'Sent you 1,200,000 aUEC');
  assert.equal(lastText(book.Wingman7.last), 'Left your party');
  assert.equal(lastText(book.Rook_77.last, s => s), 'Left the crew channel of the DRAK_Cutlass_Black');
  assert.equal(lastText(book.Kaboos_Raider.last), 'Committed Negligent Homicide against you');
  assert.equal(lastText(book.Vexx_Hauler.last), 'You sent them 7,500 aUEC');
});

test('4.10.200 Vehicle Destroyed names who destroyed your ship', () => {
  const lines = [ME, JOIN,
    at('19:01:00', `[Notice] <SHUDEvent_OnNotification> Added notification "You have joined channel 'Anvil Asgard : Argoneth'." [4] to queue.`),
    at('19:02:00', "[Notice] <Vehicle Destroyed> Vehicle 'ANVL_Asgard_932957595142' [932957595142] class 'ANVL_Asgard' (owner player [201990709919], driver [0]) destroyed: reason [Combat] level [0] -> [2] flags [4066] killer 'Kaboos_Raider' [201000000002] authority [0] [Team_CGP4][Vehicle]"),
    at('19:03:00', "[Notice] <Vehicle Destroyed> Vehicle 'AEGS_Gladius_000000000031' [000000000031] class 'AEGS_Gladius' (owner player [000000000041], driver [0]) destroyed: reason [Combat] level [0] -> [2] flags [0] killer 'TestPilot_D' [000000000042] authority [0] [Team_X][Vehicle]"),
  ];
  const book = peopleOf(lines);
  assert.deepEqual(Object.keys(book), ['Kaboos_Raider']);
  assert.equal(lastText(book.Kaboos_Raider.last, s => s), 'Destroyed your ANVL_Asgard');
});
