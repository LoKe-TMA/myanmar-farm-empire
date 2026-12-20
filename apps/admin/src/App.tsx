import { ADMIN_MODULES } from './modules.js';

export function App() {
  return (
    <main style={{ maxWidth: 960, margin: '0 auto', padding: 24 }}>
      <h1 style={{ marginTop: 0 }}>Myanmar Farm Empire — Admin Dashboard</h1>
      <p style={{ color: '#94a3b8' }}>
        Phase 1 Foundation Shell — Separate RBAC Live-Ops Console ({ADMIN_MODULES.length} registered
        modules; interactive module workflows begin in Phase 8).
      </p>
      <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
        {ADMIN_MODULES.map((mod) => (
          <li
            key={mod.id}
            style={{
              padding: 14,
              borderRadius: 10,
              background: '#1e293b',
              border: '1px solid #334155',
            }}
          >
            <div style={{ fontWeight: 600 }}>{mod.title}</div>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
              Roles: {mod.requiredRoles.join(', ')}
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
