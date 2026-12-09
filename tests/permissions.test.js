/** Règles de droits (src/services/permissions.js) : hiérarchie, rôles, rang R5. */
const test = require('node:test');
const assert = require('node:assert');
const p = require('../src/services/permissions');

const SA = { id: 1, role: 'SUPER_ADMIN', rang: 'R5' };
const R5 = { id: 2, role: 'JOUEUR', rang: 'R5' };
const R4A = { id: 3, role: 'ADMIN', rang: 'R4' };
const R4A2 = { id: 4, role: 'ADMIN', rang: 'R4' };
const A = { id: 5, role: 'ADMIN', rang: 'R3' };
const R4 = { id: 6, role: 'JOUEUR', rang: 'R4' };
const J = { id: 7, role: 'JOUEUR', rang: 'R1' };
const J3 = { id: 11, role: 'JOUEUR', rang: 'R3' };
const permis = (auteur, cible, chg) => p.refusChangement(auteur, cible, chg) === null;

test('niveaux : super admin > R5 > R4 admin > admin > joueur', () => {
  assert.deepStrictEqual([SA, R5, R4A, A, R4, J].map(p.niveau), [4, 3, 2, 1, 0, 0]);
});

test('le R5 a les droits du super admin, même sans être admin', () => {
  assert.ok(p.estAdmin(R5) && p.aDroitsSuperAdmin(R5) && p.peutChangerRoles(R5));
  assert.ok(permis(R5, J3, { role: 'ADMIN' }) && permis(R5, R4A, { role: 'JOUEUR' }) && permis(R5, J, { rang: 'R5' }));
  assert.ok(!p.peutModifierCompte(R5, SA), 'personne ne modifie le super admin');
});

test('le R4 admin change les rangs (jusqu\'à R4) et les rôles des comptes plus bas', () => {
  assert.ok(permis(R4A, J3, { role: 'ADMIN' }) && permis(R4A, A, { role: 'JOUEUR' }) && permis(R4A, J, { rang: 'R4' }));
  assert.ok(permis(R4A, J, { rang: 'R5' }), 'le R4 admin désigne le R5');
  assert.ok(!p.peutModifierCompte(R4A, R5) && !p.peutModifierCompte(R4A, R4A2), 'ni le R5 ni un autre R4 admin');
  assert.ok(!p.aDroitsSuperAdmin(R4A), 'pas les journaux');
});

test('l\'admin simple garde ses droits, sans nommer d\'admin ni donner R5', () => {
  assert.ok(permis(A, J, { rang: 'R4' }) && permis(A, R4, { rang: 'R1' }));
  assert.ok(!permis(A, J3, { role: 'ADMIN' }) && !permis(A, J, { rang: 'R5' }) && !p.peutModifierCompte(A, A));
});

test('R4 / R5 sans admin : organisent des parties ; le R4 seul n\'administre pas', () => {
  assert.ok(p.peutOrganiser(R4) && p.peutOrganiser(R5) && !p.estAdmin(R4) && !p.peutOrganiser(J));
});

test('un R1 ou un R2 ne peut pas être admin', () => {
  assert.ok(!permis(R5, J, { role: 'ADMIN' }), 'R1');
  assert.ok(!permis(SA, { id: 8, role: 'JOUEUR', rang: 'R2' }, { role: 'ADMIN' }), 'R2');
  assert.ok(permis(R4A, { id: 9, role: 'JOUEUR', rang: 'R3' }, { role: 'ADMIN' }), 'R3 oui');
  assert.ok(!permis(SA, A, { rang: 'R1' }), 'descendre un admin en R1 sans retirer le rôle');
  assert.ok(permis(SA, A, { rang: 'R1', role: 'JOUEUR' }), 'en retirant le rôle');
  assert.strictEqual(p.niveau({ id: 10, role: 'ADMIN', rang: 'R2' }), 0, 'un ancien admin R2 n\'a aucun droit');
});

test('personne ne se modifie soi-même', () => {
  for (const j of [SA, R5, R4A, A]) assert.ok(!p.peutModifierCompte(j, j));
});

// ---------------------------------------------------------------- page Jeux, désignations, gestion des comptes
const R5A = { id: 20, role: 'ADMIN', rang: 'R5' };
const R4b = { id: 21, role: 'JOUEUR', rang: 'R4' };

test('lancer un jeu : tout membre en « Pour s\'amuser », Conducteur / VIP réservés aux R4, R5, admins', () => {
  for (const objet of ['AMUSEMENT']) assert.ok([J, J3, R4, A, R5, SA].every((x) => p.peutLancerObjet(x, objet)));
  for (const objet of ['CONDUCTEUR', 'VIP']) {
    assert.ok([R4, A, R4A, R5, SA].every((x) => p.peutLancerObjet(x, objet)));
    assert.ok(![J, J3].some((x) => p.peutLancerObjet(x, objet)), 'pas les membres simples');
  }
  assert.ok(!p.peutLancerObjet({ ...J, actif: false }, 'AMUSEMENT'), 'pas un compte bloqué');
});

test('mener une salle : son organisateur, ou un R4 / R5 / admin', () => {
  assert.ok(p.peutMenerSalle(J, J.id) && p.peutMenerSalle(J, String(J.id)));
  assert.ok(!p.peutMenerSalle(J, J3.id), 'pas la salle d\'un autre');
  assert.ok(p.peutMenerSalle(R4, J.id) && p.peutMenerSalle(A, J.id));
});

test('mot de passe temporaire et suppression : R4 < R5 < admin < super admin', () => {
  assert.ok(p.peutGererCompte(R4, J) && p.peutGererCompte(R4, J3));
  assert.ok(!p.peutGererCompte(R4, R5) && !p.peutGererCompte(R4, A) && !p.peutGererCompte(R4, R4b), 'un R4 ne touche ni un R5, ni un admin, ni un autre R4');
  assert.ok(p.peutGererCompte(R5, R4) && p.peutGererCompte(R5, J));
  assert.ok(!p.peutGererCompte(R5, A) && !p.peutGererCompte(R5, R4A) && !p.peutGererCompte(R5, R5A), 'un R5 ne touche pas un admin');
  assert.ok(p.peutGererCompte(A, R5) && p.peutGererCompte(A, R4) && !p.peutGererCompte(A, R4A), 'un admin touche R5 et R4, pas un autre admin');
  assert.ok(p.peutGererCompte(SA, R5A) && !p.peutGererCompte(R5A, SA));
  assert.ok([J, R4, R5, A, SA].every((x) => !p.peutGererCompte(x, x)), 'jamais son propre compte');
  assert.ok(!p.peutGererCompte(J3, J), 'un membre simple ne gère pas de compte');
});

test('R5 : un seul en plus du super admin ; désigné par un R4 admin, le super admin ou le R5 actuel', () => {
  const R4n = { id: 30, role: 'JOUEUR', rang: 'R4' };
  assert.ok(p.peutDonnerR5(R4A, R4n) && p.peutDonnerR5(R4A, J3), 'R4 admin');
  assert.ok(p.peutDonnerR5(R4A, R4A2), 'un R4 admin peut désigner un autre R4 admin R5');
  assert.ok(p.peutDonnerR5(SA, R4n) && p.peutDonnerR5(R5, R4n), 'super admin, R5 actuel (passation)');
  assert.ok(!p.peutDonnerR5(A, R4n) && !permis(A, R4n, { rang: 'R5' }), 'pas un admin R3');
  assert.ok(!p.peutDonnerR5(R4, J3), 'pas un R4 sans admin');
  assert.ok(!p.peutDonnerR5(R4A, R4A), 'pas soi-même');
  assert.ok(!p.peutDonnerR5(R4A, SA) && !p.peutDonnerR5(R5, SA), 'le super admin ne change jamais');
  assert.ok(!p.peutDonnerR5(R4A, R5), 'déjà R5');
  assert.ok(!permis(R4A, R5, { rang: 'R4' }), 'un R4 admin ne descend pas le R5 directement (seulement par passation)');
  assert.ok(!permis(R5, SA, { rang: 'R4' }) && !permis(SA, SA, { rang: 'R4' }), 'personne ne descend le super admin');
  assert.ok(p.rangsPossibles(R4A).includes('R5') && !p.rangsPossibles(A).includes('R5'));
});
