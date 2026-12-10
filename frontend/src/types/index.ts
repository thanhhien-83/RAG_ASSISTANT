export type UserRole = 'ADMIN' | 'USER';
export type SessionType = 'CONFIG_LOOKUP' | 'TROUBLESHOOTING';
export type ConversationStatus = 'ACTIVE' | 'CLOSED';
export type MessageSender = 'USER' | 'ASSISTANT';
export type FeedbackRating = 'LIKE' | 'DISLIKE';

export interface User {
  user_id: number;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active?: boolean;
  is_online?: boolean;
  last_online?: string | null;
  created_at?: string;
}

export interface AuthResponse {
  access_token: string;
  user: User;
}

export interface RegisterPayload {
  username: string;
  password: string;
  email: string;
  full_name: string;
  role?: UserRole;
}

export interface LoginPayload {
  username: string;
  password: string;
}

export interface GoogleLoginPayload {
  accessToken?: string;
  idToken?: string;
  credential?: string;
  code?: string;
  redirectUri?: string;
}

export interface GoogleOAuthPublicConfig {
  client_id: string;
  redirect_uri: string;
  redirect_flow_enabled: boolean;
}

export interface Citation {
  citation_id?: number;
  message_id?: number;
  chunk_id: string;
  source_file: string;
  page_number: number;
  section_title: string;
  snippet_content: string;
  similarity_score: number;
}

export interface Feedback {
  feedback_id: number;
  message_id: number;
  user_id: number;
  rating: FeedbackRating;
  comment: string | null;
  created_at: string;
}

export interface RemediationAction {
  action_id: number;
  priority: string;
  title: string;
  cli_commands: string;
  rollback_commands?: string | null;
  risk_level: string;
  cycle?: number;
}

export interface ExecutedPlanFileItem {
  plan_uid: string;
  conversation_id: number;
  user_id: number;
  cycle: number;
  action_id: number;
  priority: string;
  title: string;
  cli_commands: string;
  rollback_commands?: string | null;
  risk_level: string;
  result_note?: string;
  executed_at: string;
}

export interface TroubleshootSessionState {
  conversation_id: number;
  conversation_title: string;
  user_id: number;
  symptom: string;
  current_cycle: number;
  total_steps_executed: number;
  checked_plan_ids: number[];
  executed_plans: ExecutedPlanFileItem[];
  updated_at: string;
}

export interface Message {
  message_id: number;
  conversation_id: number;
  sender: MessageSender;
  content: string;
  diagnosis?: string | null;
  content_bonus?: string | null;
  cli_commands?: string | null;
  check_output?: string | null;
  remediation_plans?: string | null;
  remediation_results?: string | null;
  created_at: string;
  execution_time_ms?: number | null;
  citations?: Citation[];
  feedback?: Feedback | null;
}

export interface Conversation {
  conversation_id: number;
  user_id: number;
  title: string;
  session_type: SessionType;
  status: ConversationStatus;
  created_at: string;
  updated_at: string;
}

export interface ConversationMessagesResponse {
  conversation: Conversation;
  messages: Message[];
  troubleshoot_state?: TroubleshootSessionState | null;
}

export interface QueryResponse {
  conversation_id: number;
  retrieval_status: 'SUCCESS' | 'FALLBACK' | 'OUT_OF_DOMAIN' | string;
  execution_time_ms: number;
  user_message: Message;
  assistant_message: Message;
}

export interface TroubleshootRequestPayload {
  phase: 1 | 2 | 3 | 4;
  symptom: string;
  additionalContext?: string;
  checkOutput?: string;
  remediationResults?: string;
  checkedPlanIds?: number[];
  cycleNumber?: number;
}

export interface TroubleshootResponse {
  conversation_id: number;
  conversation_status: ConversationStatus;
  phase: number;
  retrieval_status: 'SUCCESS' | 'FALLBACK' | 'OUT_OF_DOMAIN' | string;
  current_steps_completed: number[];
  next_action_required_from: string;
  diagnosis: string | null;
  clarification_questions: string[];
  cli_commands: string | null;
  root_cause: string | null;
  remediation_plans: RemediationAction[];
  guidance: string;
  execution_time_ms: number;
  troubleshoot_state?: TroubleshootSessionState | null;
  user_message: Message;
  assistant_message: Message;
}

export interface ScopeTopicItem {
  id: string;
  name: string;
  description: string;
  is_default: boolean;
  source_files: string[];
}

export interface SuggestedScopeTopic {
  id: string;
  name: string;
  description: string;
  already_exists: boolean;
}

export interface DocumentItem {
  document_id: number;
  user_id: number;
  file_name: string;
  file_path: string;
  file_size: number;
  total_pages: number;
  subtracted_pages?: number;
  is_indexed: boolean;
  uploaded_at: string;
}

export interface CreateDocumentPayload {
  user_id?: number;
  file_name: string;
  file_path: string;
  file_size: number;
  total_pages: number;
  is_indexed?: boolean;
}

export interface SystemCounters {
  total_documents: number;
  total_chunks: number;
  total_users: number;
  total_admins: number;
  total_accounts: number;
  total_conversations: number;
  total_messages: number;
  total_feedbacks: number;
  like_feedbacks: number;
  dislike_feedbacks: number;
  online_users: number;
}

export interface DocumentRetrievalStat {
  document_id: number | null;
  file_name: string;
  total_pages: number | null;
  is_indexed: boolean;
  retrieval_count: number;
  avg_similarity_score: number;
}

export interface TopFeedbackItem {
  feedback_id: number;
  message_id: number;
  rating: FeedbackRating;
  comment: string | null;
  created_at: string;
  user: {
    user_id: number;
    username: string;
    full_name: string;
    email: string;
  } | null;
  message: {
    message_id: number;
    conversation_id: number;
    conversation_title: string | null;
    content: string;
    created_at?: string;
    citations?: Citation[];
  } | null;
}

export interface AdminStatsResponse {
  counters: SystemCounters;
  document_retrievals: DocumentRetrievalStat[];
  top_feedbacks: TopFeedbackItem[];
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

