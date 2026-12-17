#include <stdio.h>
#include <string>
#include <vector>
#include <iostream>

using namespace std;

#define MAX_COLUMNS 32

typedef vector<string> Row;

// The separator must not occur inside a field.
static string CleanField(const string &field)
{
    string out;
    for (unsigned int i = 0; i < field.size(); i++)
    {
        if (field[i] == ';')
            out += ',';
        else
            out += field[i];
    }
    return out;
}

// Returns the row without its last column (the internal row id).
static Row WithoutId(const Row &row)
{
    Row result;
    for (unsigned int i = 0; i < row.size() - 1; i++)
        result.push_back(row[i]);
    return result;
}

int ExportRows(const char *path, const vector<Row> &rows)
{
    FILE *f = fopen(path, "w");
    if (f == NULL)
        return -1;
    for (unsigned int r = 0; r < rows.size(); r++)
    {
        Row row = WithoutId(rows[r]);
        for (unsigned int c = 0; c < row.size() && c < MAX_COLUMNS; c++)
            fprintf(f, "%s%s", c ? ";" : "", CleanField(row[c]).c_str());
        fprintf(f, "\n");
    }
    fclose(f);
    cout << "exported " << rows.size() << endl;
    return 0;
}
