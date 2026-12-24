// Default nickname: broker server plus the last three digits of the login, e.g. "Deriv-Demo 567".
export const nicknameFor = (server: string, login: string) => {
  const name = server.trim(), digits = login.trim().slice(-3);
  return name && digits ? `${name} ${digits}` : name;
};
