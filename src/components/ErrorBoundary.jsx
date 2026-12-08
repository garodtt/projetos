import { Component } from 'react';
import { AlertTriangleIcon } from './icons/Icons';

// Se uma tela quebrar, mostra um aviso com "Tentar de novo" em vez de deixar
// a página toda em branco. Volta sozinho quando o usuário troca de tela.
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Erro na tela:', error, info?.componentStack);
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="error-screen" role="alert">
        <span className="error-screen-icon"><AlertTriangleIcon width={26} /></span>
        <h2>Esta tela não carregou</h2>
        <p>Algo deu errado ao mostrar esta parte do sistema. Seus dados estão salvos. Tente de novo; se continuar, recarregue a página.</p>
        <p className="error-screen-detail">{String(this.state.error?.message || this.state.error)}</p>
        <div className="error-screen-actions">
          <button className="primary" onClick={() => this.setState({ error: null })}>Tentar de novo</button>
          <button className="secondary" onClick={() => window.location.reload()}>Recarregar a página</button>
        </div>
      </div>
    );
  }
}
