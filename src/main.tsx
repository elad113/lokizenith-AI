import './firebase';
import './index.css';
import {
  SCOPES,
  initAuth,
  googleSignIn,
  signInWithGoogleAccount,
  getAccessToken,
  getCurrentUser,
  logout,
  listGmailMessages,
  sendGmailMessage,
} from './workspaceAuth';

declare global {
  interface Window {
    LZWorkspaceAuth?: {
      SCOPES: string[];
      initAuth: typeof initAuth;
      googleSignIn: typeof googleSignIn;
      signInWithGoogleAccount: typeof signInWithGoogleAccount;
      getAccessToken: typeof getAccessToken;
      getCurrentUser: typeof getCurrentUser;
      logout: typeof logout;
      listGmailMessages: typeof listGmailMessages;
      sendGmailMessage: typeof sendGmailMessage;
    };
  }
}

window.LZWorkspaceAuth = {
  SCOPES,
  initAuth,
  googleSignIn,
  signInWithGoogleAccount,
  getAccessToken,
  getCurrentUser,
  logout,
  listGmailMessages,
  sendGmailMessage,
};

initAuth();
