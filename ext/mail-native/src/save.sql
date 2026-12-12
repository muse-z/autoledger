BEGIN IMMEDIATE;
INSERT INTO books(revision,body)
  SELECT coalesce(max(revision),0)+1,'__BODY__' FROM books;
DELETE FROM books WHERE revision <= (SELECT max(revision)-3 FROM books);
COMMIT;
