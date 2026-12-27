import React from 'react';

// Atrapa errores de render para que NUNCA quede la pantalla en negro.
// Muestra el mensaje del error y un botón para reintentar.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, info: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    this.setState({ info });
    // eslint-disable-next-line no-console
    console.error('Error capturado por ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.error) {
      const msg = this.state.error && this.state.error.message ? this.state.error.message : String(this.state.error);
      return (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: '#111827', color: '#f8fafc',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'Consolas, monospace', padding: 24, boxSizing: 'border-box',
        }}>
          <div style={{ maxWidth: 720, width: '100%' }}>
            <h2 style={{ margin: '0 0 12px', color: '#f87171' }}>⚠️ Error en la interfaz</h2>
            <pre style={{
              background: 'rgba(0,0,0,0.4)', padding: 14, borderRadius: 10,
              overflow: 'auto', fontSize: 12, color: '#e2e8f0', maxHeight: 260,
            }}>
              {msg}
            </pre>
            <button
              onClick={() => { this.setState({ error: null, info: null }); }}
              style={{
                background: '#1d4ed8', color: '#fff', border: 'none',
                padding: '10px 22px', borderRadius: 8, fontSize: 14, cursor: 'pointer',
              }}
            >
              Reintentar
            </button>
            {process.env.NODE_ENV !== 'production' && this.state.info && (
              <button
                onClick={() => { window.dispatchEvent(new CustomEvent('duraba:mostrar_error', { detail: `${msg}\n\n${this.state.info && this.state.info.componentStack || ''}` })); }}
                style={{
                  background: 'transparent', color: '#94a3b8', border: '1px solid #475569',
                  padding: '10px 18px', borderRadius: 8, fontSize: 13, cursor: 'pointer',
                  marginLeft: 10,
                }}
              >
                Copiar a consola
              </button>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;