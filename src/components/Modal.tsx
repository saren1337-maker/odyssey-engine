import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  title?: string;
  subtitle?: string;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  dismissable?: boolean;
}

export function Modal({ title, subtitle, icon, onClose, children, footer, size = 'md', className = '', dismissable = true }: ModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissable) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, dismissable]);

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && dismissable) onClose(); }}>
      <div className={`modal-card modal-${size} ${className}`} role="dialog" aria-modal="true" aria-label={title ?? 'Dialog'}>
        {title && (
          <div className="modal-head">
            {icon && <div className="modal-icon">{icon}</div>}
            <div className="modal-heading">
              <h2>{title}</h2>
              {subtitle && <p>{subtitle}</p>}
            </div>
            {dismissable && (
              <button className="icon-btn" onClick={onClose} title="Close" aria-label="Close"><X size={18} /></button>
            )}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
