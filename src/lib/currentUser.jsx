import { createContext, useContext } from 'react';

// Quem está logado e o que pode fazer — disponível pra qualquer componente
// sem precisar passar props por toda a árvore.
//   isManager: admin ou coordenador (cadastra pessoas/áreas, calendário,
//              equipe do projeto, aprova ajustes, fecha o mês, vê custos)
const CurrentUserContext = createContext({ userId: null, email: null, role: null, isAdmin: false, isManager: false });

export function CurrentUserProvider({ userId, email, role, children }) {
  const value = {
    userId,
    email,
    role,
    isAdmin: role === 'admin',
    isManager: role === 'admin' || role === 'coordenador',
  };
  return <CurrentUserContext.Provider value={value}>{children}</CurrentUserContext.Provider>;
}

export function useCurrentUser() {
  return useContext(CurrentUserContext);
}
