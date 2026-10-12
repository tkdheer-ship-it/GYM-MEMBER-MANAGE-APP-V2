import React from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline' | 'danger';
}

export const Button: React.FC<ButtonProps> = ({ variant = 'primary', className = '', children, ...props }) => {
  const baseStyle = "font-mono text-xs uppercase tracking-widest px-4 py-2.5 transition-colors border";
  
  let variantStyle = "";
  if (variant === 'primary') {
    variantStyle = "bg-forest text-paper border-forest hover:bg-forest/90";
  } else if (variant === 'outline') {
    variantStyle = "bg-transparent text-forest border-hairline hover:bg-forest/5";
  } else if (variant === 'danger') {
    variantStyle = "bg-coral text-paper border-coral hover:bg-coral/90";
  }

  return (
    <button className={`${baseStyle} ${variantStyle} ${className}`} {...props}>
      {children}
    </button>
  );
};
