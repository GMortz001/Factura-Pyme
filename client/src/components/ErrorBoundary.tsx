import { Component, type ErrorInfo, type ReactNode } from 'react';
import { IconAlert, IconRefresh } from './Icons';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Error inesperado en la interfaz.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('ErrorBoundary capturó una excepción de UI:', error, info);
  }

  handleRecover = (): void => {
    this.setState({ hasError: false, errorMessage: null });
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F3F4F6] p-5 text-[#111827]">
          <div className="pos-card w-full max-w-md space-y-4 rounded-xl p-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B91C1C]">
              <IconAlert width={24} height={24} />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#111827]">
                Ocurrió un fallo temporal en la pantalla
              </h1>
              <p className="mt-1 text-sm font-medium text-[#6B7280]">
                Tus pedidos y cuentas en el servidor están seguros. Toca el botón para
                retomar el turno.
              </p>
              {this.state.errorMessage && (
                <p className="mt-2 rounded-lg bg-[#F3F4F6] px-3 py-1.5 text-xs font-mono text-[#6B7280]">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={this.handleRecover}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#C83E2B] px-5 text-sm font-bold text-white transition hover:bg-[#B03221]"
            >
              <IconRefresh width={16} height={16} />
              <span>Recargar pantalla</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
