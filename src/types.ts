export interface NoteSummary {
  id: string;
  xsecToken: string;
  title: string;
  content: string;
  author: string;
  authorId: string;
  likes: string;
  comments: string;
  collects: string;
  cover: string;
  images: string[];
  type: string;
  url: string;
}

export interface NoteDetail extends NoteSummary {
  tags: string[];
  liked: boolean;
  collected: boolean;
  commentList: unknown[];
  rawHint?: string;
}
