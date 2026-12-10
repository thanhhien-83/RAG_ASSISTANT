import { apiClient } from './client';
import { Feedback, FeedbackRating } from '../types';

export interface SubmitFeedbackInput {
  messageId: number;
  rating: FeedbackRating;
  comment?: string;
}

export const feedbackApi = {
  // API #8: POST /api/feedbacks
  async submitFeedback(input: SubmitFeedbackInput): Promise<Feedback> {
    const { data } = await apiClient.post<Feedback>('/feedbacks', input);
    return data;
  },
};

